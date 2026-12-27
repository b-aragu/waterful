import {
  FIXED_DT,
  PEG_POSITIONS,
  PEG_TIP_Y,
  RING_COLORS,
  RING_COUNT,
  type DifficultyId,
  type PumpSide,
} from '@waterful/shared/core';
import type { SimulationSnapshot, ToySimulation } from '@waterful/shared';
import type { SoundEngine } from '../audio/SoundEngine.js';
import type { StageRenderer } from '../render/StageRenderer.js';

export type SoloPhase = 'countdown' | 'playing' | 'paused' | 'finished';

export interface SoloCallbacks {
  onHudUpdate: (snap: SimulationSnapshot, phase: SoloPhase, countdownVal: number) => void;
  onFinished: (elapsedMs: number, difficulty: DifficultyId) => void;
}

type SharedPhysicsModule = typeof import('@waterful/shared');

let cachedPhysicsModule: SharedPhysicsModule | null = null;
let loadingPhysicsPromise: Promise<SharedPhysicsModule> | null = null;

/**
 * Runs a completely local fixed-60Hz Rapier 3D ToySimulation for Solo practice mode.
 * Loads Rapier WASM lazily so the main menu and online multiplayer boot instantly!
 */
export class SoloController {
  private sim: ToySimulation | null = null;
  private stage: StageRenderer;
  private sound: SoundEngine;
  private cb: SoloCallbacks;

  private difficulty: DifficultyId = 'classic';
  private phase: SoloPhase = 'countdown';
  private countdownRemainingMs = 3000;
  private countdownLastTickMs = 0;
  private lastCountdownInt = 4;
  private accumulator = 0;
  private lastHudPush = 0;

  constructor(stage: StageRenderer, sound: SoundEngine, cb: SoloCallbacks) {
    this.stage = stage;
    this.sound = sound;
    this.cb = cb;
  }

  isPhysicsLoaded(): boolean {
    return cachedPhysicsModule !== null;
  }

  async prepare(): Promise<SharedPhysicsModule> {
    if (cachedPhysicsModule) return cachedPhysicsModule;
    if (!loadingPhysicsPromise) {
      loadingPhysicsPromise = import('@waterful/shared').then(async (mod) => {
        await mod.initRapier();
        cachedPhysicsModule = mod;
        return mod;
      }).catch((err) => {
        loadingPhysicsPromise = null;
        throw err;
      });
    }
    return loadingPhysicsPromise;
  }

  async start(difficulty: DifficultyId): Promise<void> {
    const mod = await this.prepare();
    this.dispose();
    this.stage.localToy.stopVictoryCelebration();
    this.difficulty = difficulty;
    this.sim = new mod.ToySimulation({
      seed: Math.floor(Math.random() * 999999) + 1,
      difficulty,
      targetRings: RING_COUNT,
      callbacks: {
        onRingPlaced: (ringIndex, pegIndex, placedCount) => {
          this.sound.playRingPlaced(placedCount, false);
          this.stage.localToy.spawnCelebrationBurst(pegIndex, RING_COLORS[ringIndex] ?? '#ffd23f');
        },
        onCollision: (intensity) => {
          this.sound.playRingClink(intensity);
        },
      },
    });
    this.phase = 'countdown';
    this.countdownRemainingMs = 3000;
    this.countdownLastTickMs = Date.now();
    this.lastCountdownInt = 4;
    this.accumulator = 0;
    const snap = this.sim.getSnapshot();
    this.stage.syncLocal(snap.rings, 0, 0);
    this.cb.onHudUpdate(snap, this.phase, 3);
  }

  setPump(side: PumpSide, pressed: boolean): void {
    this.stage.localToy.setPumpVisual(side, pressed);
    if (!this.sim || this.phase !== 'playing') return;
    const was = side === 0 ? this.sim.getSnapshot().pumpLeft : this.sim.getSnapshot().pumpRight;
    this.sim.setPump(side, pressed);
    if (pressed && !was) {
      this.sound.playPumpPress(side);
    } else if (!pressed && was) {
      this.sound.playPumpRelease();
    }
  }

  /** Local Solo-only test/QA helper for verifying ring-placement & victory visuals. */
  dropRingOnPegForQa(ringIndex: number, pegIndex: 0 | 1): void {
    if (!this.sim) return;
    const snap = this.sim.getSnapshot();
    const ring = snap.rings[ringIndex];
    if (!ring || ring.placedPeg >= 0) return;
    this.sim.setRingPoseForTest(ringIndex, { x: PEG_POSITIONS[pegIndex], y: PEG_TIP_Y + 0.55, z: 0 });
  }

  /** Local Solo-only helper to fast-step simulation synchronously during automated QA. */
  stepForQa(steps: number): void {
    if (!this.sim || this.phase !== 'playing') return;
    for (let i = 0; i < steps; i++) {
      this.sim.step(FIXED_DT);
      if (this.sim.isCompleted()) {
        this.completeSolo();
        return;
      }
    }
    const snap = this.sim.getSnapshot();
    this.stage.syncLocal(snap.rings, snap.jetLeft, snap.jetRight);
    this.cb.onHudUpdate(snap, this.phase, 0);
  }

  private completeSolo(): void {
    if (!this.sim) return;
    this.phase = 'finished';
    this.setPump(0, false);
    this.setPump(1, false);
    this.sound.playVictory();
    this.stage.localToy.startVictoryCelebration();
    const finalSnap = this.sim.getSnapshot();
    this.stage.syncLocal(finalSnap.rings, finalSnap.jetLeft, finalSnap.jetRight);
    this.cb.onHudUpdate(finalSnap, this.phase, 0);
    this.cb.onFinished(finalSnap.finishTimeMs || finalSnap.elapsedMs, this.difficulty);
  }

  pause(): void {
    if (this.phase === 'playing' || this.phase === 'countdown') {
      if (this.phase === 'countdown') {
        const now = Date.now();
        this.countdownRemainingMs = Math.max(0, this.countdownRemainingMs - Math.max(0, now - this.countdownLastTickMs));
      }
      this.setPump(0, false);
      this.setPump(1, false);
      this.phase = 'paused';
      if (this.sim) this.cb.onHudUpdate(this.sim.getSnapshot(), this.phase, Math.ceil(this.countdownRemainingMs / 1000));
    }
  }

  resume(): void {
    if (this.phase === 'paused') {
      this.countdownLastTickMs = Date.now();
      this.phase = this.countdownRemainingMs > 0 ? 'countdown' : 'playing';
      if (this.sim) this.cb.onHudUpdate(this.sim.getSnapshot(), this.phase, Math.ceil(this.countdownRemainingMs / 1000));
    }
  }

  getPhase(): SoloPhase {
    return this.phase;
  }

  getSnapshot(): SimulationSnapshot | null {
    return this.sim?.getSnapshot() ?? null;
  }

  update(dt: number, nowMs: number): void {
    if (!this.sim) return;

    if (this.phase === 'countdown') {
      const now = Date.now();
      const elapsed = Math.max(0, now - this.countdownLastTickMs);
      this.countdownLastTickMs = now;
      this.countdownRemainingMs -= elapsed;
      const ceilVal = Math.max(0, Math.ceil(this.countdownRemainingMs / 1000));
      if (ceilVal < this.lastCountdownInt) {
        this.lastCountdownInt = ceilVal;
        this.sound.playCountdown(ceilVal);
        this.cb.onHudUpdate(this.sim.getSnapshot(), this.phase, ceilVal);
      }
      if (this.countdownRemainingMs <= 0) {
        this.countdownRemainingMs = 0;
        this.phase = 'playing';
        this.accumulator = 0;
        this.sound.playCountdown(0);
        this.cb.onHudUpdate(this.sim.getSnapshot(), this.phase, 0);
      }
    } else if (this.phase === 'playing') {
      this.accumulator = Math.min(this.accumulator + dt, FIXED_DT * 6);
      while (this.accumulator >= FIXED_DT) {
        this.sim.step(FIXED_DT);
        this.accumulator -= FIXED_DT;
        if (this.sim.isCompleted()) {
          this.completeSolo();
          return;
        }
      }
      const snap = this.sim.getSnapshot();
      this.stage.syncLocal(snap.rings, snap.jetLeft, snap.jetRight);
      if (nowMs - this.lastHudPush >= 65) {
        this.lastHudPush = nowMs;
        this.cb.onHudUpdate(snap, this.phase, 0);
      }
    }
  }

  dispose(): void {
    this.stage.localToy.stopVictoryCelebration();
    this.sim?.dispose();
    this.sim = null;
  }
}
