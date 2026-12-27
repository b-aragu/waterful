import type { RingTransform } from '@waterful/shared/core';

interface BufferedFrame {
  timeMs: number;
  rings: RingTransform[];
  jetLeft: number;
  jetRight: number;
  placedCount: number;
}

/**
 * Smoothly interpolates authoritative server ring snapshots (~45ms buffer)
 * using linear position interpolation and quaternion slerp for silky 60 FPS
 * rendering regardless of 30 Hz network patch cadence or jitter.
 */
export class SnapshotBuffer {
  private frames: BufferedFrame[] = [];
  private readonly interpDelayMs: number;
  private readonly maxFrames = 16;

  constructor(interpDelayMs = 45) {
    this.interpDelayMs = interpDelayMs;
  }

  clear(): void {
    this.frames.length = 0;
  }

  push(frame: BufferedFrame): void {
    const clonedRings = frame.rings.map((r) => ({ ...r }));
    this.frames.push({
      timeMs: frame.timeMs,
      rings: clonedRings,
      jetLeft: frame.jetLeft,
      jetRight: frame.jetRight,
      placedCount: frame.placedCount,
    });
    if (this.frames.length > this.maxFrames) {
      this.frames.shift();
    }
  }

  sample(nowMs: number): BufferedFrame | null {
    if (this.frames.length === 0) return null;
    if (this.frames.length === 1) return this.frames[0];

    const renderTime = nowMs - this.interpDelayMs;
    const last = this.frames[this.frames.length - 1];
    if (renderTime >= last.timeMs) return last;

    const first = this.frames[0];
    if (renderTime <= first.timeMs) return first;

    let idx = 0;
    for (let i = 0; i < this.frames.length - 1; i++) {
      if (this.frames[i].timeMs <= renderTime && this.frames[i + 1].timeMs >= renderTime) {
        idx = i;
        break;
      }
    }

    const a = this.frames[idx];
    const b = this.frames[idx + 1];
    const span = b.timeMs - a.timeMs;
    const t = span > 0 ? Math.max(0, Math.min(1, (renderTime - a.timeMs) / span)) : 1;

    const rings: RingTransform[] = a.rings.map((ra, i) => {
      const rb = b.rings[i];
      if (!rb) return ra;
      // Smoothly slerp unit quaternions along the shortest arc
      let bx = rb.qx;
      let by = rb.qy;
      let bz = rb.qz;
      let bw = rb.qw;
      let dot = ra.qx * bx + ra.qy * by + ra.qz * bz + ra.qw * bw;
      if (dot < 0) {
        dot = -dot;
        bx = -bx;
        by = -by;
        bz = -bz;
        bw = -bw;
      }
      let qx: number;
      let qy: number;
      let qz: number;
      let qw: number;
      if (dot > 0.9995) {
        qx = ra.qx + (bx - ra.qx) * t;
        qy = ra.qy + (by - ra.qy) * t;
        qz = ra.qz + (bz - ra.qz) * t;
        qw = ra.qw + (bw - ra.qw) * t;
      } else {
        const theta0 = Math.acos(dot);
        const theta = theta0 * t;
        const sinTheta = Math.sin(theta);
        const sinTheta0 = Math.sin(theta0);
        const s0 = Math.cos(theta) - (dot * sinTheta) / sinTheta0;
        const s1 = sinTheta / sinTheta0;
        qx = s0 * ra.qx + s1 * bx;
        qy = s0 * ra.qy + s1 * by;
        qz = s0 * ra.qz + s1 * bz;
        qw = s0 * ra.qw + s1 * bw;
      }
      const norm = Math.hypot(qx, qy, qz, qw) || 1;
      return {
        x: ra.x + (rb.x - ra.x) * t,
        y: ra.y + (rb.y - ra.y) * t,
        z: ra.z + (rb.z - ra.z) * t,
        qx: qx / norm,
        qy: qy / norm,
        qz: qz / norm,
        qw: qw / norm,
        placedPeg: rb.placedPeg,
      };
    });

    return {
      timeMs: renderTime,
      rings,
      jetLeft: a.jetLeft + (b.jetLeft - a.jetLeft) * t,
      jetRight: a.jetRight + (b.jetRight - a.jetRight) * t,
      placedCount: b.placedCount,
    };
  }
}
