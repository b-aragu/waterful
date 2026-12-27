import { beforeAll, describe, expect, it } from 'vitest';
import {
  CHAMBER,
  FIXED_DT,
  PEG_BASE_Y,
  PEG_POSITIONS,
  PEG_TIP_Y,
  RING_COUNT,
} from '../constants.js';
import { initRapier } from './rapier.js';
import { ToySimulation } from './ToySimulation.js';

beforeAll(async () => {
  await initRapier();
});

function runSteps(sim: ToySimulation, count: number): void {
  for (let i = 0; i < count; i++) {
    sim.step(FIXED_DT);
  }
}

describe('ToySimulation (Rapier 3D Compound Torus Physics)', () => {
  it('flat ring dropped over peg 0 physically slides down and scores', () => {
    const sim = new ToySimulation({ seed: 42 });
    try {
      // Clear other rings far out of the way on the opposite side
      for (let i = 1; i < RING_COUNT; i++) {
        sim.setRingPoseForTest(i, { x: 2.2, y: 0.6 + i * 0.7, z: 0 });
      }
      // Drop ring 0 flat directly above peg 0 tip
      sim.setRingPoseForTest(0, { x: PEG_POSITIONS[0], y: PEG_TIP_Y + 0.55, z: 0 });

      runSteps(sim, 260); // ~4.3s

      const snap = sim.getSnapshot();
      expect(snap.rings[0].placedPeg).toBe(0);
      expect(snap.placedCount).toBe(1);
      // Verify it settled physically near pedestal top without teleporting above tip
      expect(snap.rings[0].y).toBeGreaterThanOrEqual(PEG_BASE_Y - 0.05);
      expect(snap.rings[0].y).toBeLessThan(PEG_BASE_Y + 0.45);
    } finally {
      sim.dispose();
    }
  });

  it('tilted ring clipping the peg tip rim bounces off and does NOT score', () => {
    const sim = new ToySimulation({ seed: 99 });
    try {
      for (let i = 1; i < RING_COUNT; i++) {
        sim.setRingPoseForTest(i, { x: 2.2, y: 0.6 + i * 0.7, z: 0 });
      }
      // Tilt 78 deg and position so the solid ring rim strikes the peg tip off-center
      const angle = (78 * Math.PI) / 180;
      sim.setRingPoseForTest(
        0,
        { x: PEG_POSITIONS[0] + 0.36, y: PEG_TIP_Y + 0.65, z: 0 },
        { x: 0, y: 0, z: Math.sin(angle / 2), w: Math.cos(angle / 2) }
      );

      runSteps(sim, 220);

      const snap = sim.getSnapshot();
      expect(snap.rings[0].placedPeg).toBe(-1);
      expect(snap.placedCount).toBe(0);
    } finally {
      sim.dispose();
    }
  });

  it('ring dropped beside peg falls past it and does NOT score', () => {
    const sim = new ToySimulation({ seed: 101 });
    try {
      for (let i = 1; i < RING_COUNT; i++) {
        sim.setRingPoseForTest(i, { x: -2.2, y: 0.6 + i * 0.7, z: 0 });
      }
      // Dropped 0.68 units away from peg 1 — hole does not surround peg
      sim.setRingPoseForTest(0, { x: PEG_POSITIONS[1] + 0.68, y: PEG_TIP_Y + 0.6, z: 0 });

      runSteps(sim, 240);

      const snap = sim.getSnapshot();
      expect(snap.rings[0].placedPeg).toBe(-1);
      expect(snap.placedCount).toBe(0);
    } finally {
      sim.dispose();
    }
  });

  it('two rings dropped sequentially onto peg 1 physically stack and both score', () => {
    const sim = new ToySimulation({ seed: 7 });
    try {
      for (let i = 2; i < RING_COUNT; i++) {
        sim.setRingPoseForTest(i, { x: -2.2, y: 0.6 + i * 0.7, z: 0 });
      }
      sim.setRingPoseForTest(0, { x: PEG_POSITIONS[1], y: PEG_TIP_Y + 0.55, z: 0 });
      runSteps(sim, 220);

      sim.setRingPoseForTest(1, { x: PEG_POSITIONS[1], y: PEG_TIP_Y + 0.65, z: 0 });
      runSteps(sim, 240);

      const snap = sim.getSnapshot();
      expect(snap.rings[0].placedPeg).toBe(1);
      expect(snap.rings[1].placedPeg).toBe(1);
      expect(snap.placedCount).toBe(2);
      // Second ring must sit physically higher than the first ring
      expect(snap.rings[1].y).toBeGreaterThan(snap.rings[0].y + 0.14);
    } finally {
      sim.dispose();
    }
  });

  it('firing left and right jets lifts rings inside chamber bounds with finite poses', () => {
    const sim = new ToySimulation({ seed: 2026 });
    try {
      const startYs = sim.getSnapshot().rings.map((r) => r.y);
      sim.setPump(0, true);
      sim.setPump(1, true);
      runSteps(sim, 30);
      sim.setPump(0, false);
      sim.setPump(1, false);
      runSteps(sim, 20);
      sim.setPump(0, true);
      runSteps(sim, 25);

      const snap = sim.getSnapshot();
      let liftedCount = 0;
      snap.rings.forEach((r, idx) => {
        expect(Number.isFinite(r.x)).toBe(true);
        expect(Number.isFinite(r.y)).toBe(true);
        expect(Number.isFinite(r.z)).toBe(true);
        expect(r.x).toBeGreaterThanOrEqual(CHAMBER.MIN_X - 0.15);
        expect(r.x).toBeLessThanOrEqual(CHAMBER.MAX_X + 0.15);
        expect(r.y).toBeGreaterThanOrEqual(CHAMBER.MIN_Y - 0.15);
        expect(r.y).toBeLessThanOrEqual(CHAMBER.MAX_Y + 0.15);
        if (r.y > startYs[idx] + 0.45) liftedCount++;
      });
      expect(liftedCount).toBeGreaterThanOrEqual(2);
    } finally {
      sim.dispose();
    }
  });

  it('determinism: identical seed and inputs produce identical simulation states', () => {
    const a = new ToySimulation({ seed: 55555 });
    const b = new ToySimulation({ seed: 55555 });
    try {
      a.setPump(0, true);
      b.setPump(0, true);
      runSteps(a, 40);
      runSteps(b, 40);

      a.setPump(0, false);
      b.setPump(0, false);
      a.setPump(1, true);
      b.setPump(1, true);
      runSteps(a, 50);
      runSteps(b, 50);

      const sa = a.getSnapshot();
      const sb = b.getSnapshot();
      for (let i = 0; i < RING_COUNT; i++) {
        expect(sa.rings[i].x).toBeCloseTo(sb.rings[i].x, 5);
        expect(sa.rings[i].y).toBeCloseTo(sb.rings[i].y, 5);
        expect(sa.rings[i].z).toBeCloseTo(sb.rings[i].z, 5);
      }
      expect(sa.placedCount).toBe(sb.placedCount);
    } finally {
      a.dispose();
      b.dispose();
    }
  });

  it('stress test: 2,000 rapid-pumping steps stay finite, contained inside chamber, and mobile', () => {
    const sim = new ToySimulation({ seed: 90210 });
    try {
      const startPositions = sim.getSnapshot().rings.map((r) => ({ x: r.x, y: r.y, z: r.z }));
      let maxDisplacement = 0;

      for (let step = 0; step < 2000; step++) {
        // Alternate frantic bursts, simultaneous holds, and brief pauses
        if (step % 45 === 0) {
          sim.setPump(0, true);
          sim.setPump(1, step % 90 === 0);
        } else if (step % 45 === 18) {
          sim.setPump(0, false);
          sim.setPump(1, true);
        } else if (step % 45 === 34) {
          sim.setPump(0, false);
          sim.setPump(1, false);
        }
        sim.step(FIXED_DT);

        if (step % 100 === 99) {
          const snap = sim.getSnapshot();
          for (let i = 0; i < RING_COUNT; i++) {
            const r = snap.rings[i];
            expect(Number.isFinite(r.x)).toBe(true);
            expect(Number.isFinite(r.y)).toBe(true);
            expect(Number.isFinite(r.z)).toBe(true);
            expect(Number.isFinite(r.qw)).toBe(true);
            expect(r.x).toBeGreaterThanOrEqual(CHAMBER.MIN_X - 0.16);
            expect(r.x).toBeLessThanOrEqual(CHAMBER.MAX_X + 0.16);
            expect(r.y).toBeGreaterThanOrEqual(CHAMBER.MIN_Y - 0.16);
            expect(r.y).toBeLessThanOrEqual(CHAMBER.MAX_Y + 0.16);
            expect(r.z).toBeGreaterThanOrEqual(CHAMBER.MIN_Z - 0.16);
            expect(r.z).toBeLessThanOrEqual(CHAMBER.MAX_Z + 0.16);
            const d = Math.hypot(
              r.x - startPositions[i].x,
              r.y - startPositions[i].y,
              r.z - startPositions[i].z
            );
            if (d > maxDisplacement) maxDisplacement = d;
          }
        }
      }

      // Confirm rings actively circulate and never freeze permanently in a corner
      expect(maxDisplacement).toBeGreaterThan(1.0);
    } finally {
      sim.dispose();
    }
  });
});
