import {
  RING_COLORS,
  type MatchPhase,
  type MatchState,
  type PlayerState,
  type PumpSide,
  type RingPlacedEvent,
  type RingTransform,
} from '@waterful/shared/core';
import type { SoundEngine } from '../audio/SoundEngine.js';
import type { NetworkClient } from '../network/NetworkClient.js';
import type { StageRenderer } from '../render/StageRenderer.js';
import { SnapshotBuffer } from './SnapshotBuffer.js';

export interface OnlineViewSnapshot {
  roomCode: string;
  isPrivate: boolean;
  phase: MatchPhase;
  countdownValue: number;
  elapsedMs: number;
  targetRings: number;
  winnerSessionId: string;
  winReason: string;
  local: PlayerState | null;
  opponent: PlayerState | null;
}

/**
 * Bridges authoritative Colyseus server state updates into the dual-viewport
 * 3D StageRenderer using smooth SnapshotBuffer interpolation, while providing
 * zero-latency local visual/audio/haptic pump feedback.
 */
export class OnlineController {
  private net: NetworkClient;
  private stage: StageRenderer;
  private sound: SoundEngine;
  private localBuffer = new SnapshotBuffer(45);
  private opponentBuffer = new SnapshotBuffer(45);
  private latestState: MatchState | null = null;
  private localHeld: [boolean, boolean] = [false, false];
  private localBurst: [number, number] = [0, 0];
  private lastCountdownVal = 4;
  private lastPhase: MatchPhase = 'waiting';
  private lastOpponentPresent = false;

  constructor(net: NetworkClient, stage: StageRenderer, sound: SoundEngine) {
    this.net = net;
    this.stage = stage;
    this.sound = sound;
  }

  reset(): void {
    this.localBuffer.clear();
    this.opponentBuffer.clear();
    this.latestState = null;
    this.localHeld = [false, false];
    this.localBurst = [0, 0];
    this.lastCountdownVal = 4;
    this.lastPhase = 'waiting';
    this.lastOpponentPresent = false;
    this.stage.localToy.stopVictoryCelebration();
    this.stage.opponentToy.stopVictoryCelebration();
  }

  handleState(state: MatchState): OnlineViewSnapshot {
    this.latestState = state;
    const mySid = this.net.getSessionId();
    const players = Array.from(state.players.values());
    const local = players.find((p) => p.sessionId === mySid) ?? null;
    const opponent = players.find((p) => p.sessionId !== mySid) ?? null;

    if (opponent && !this.lastOpponentPresent) {
      this.sound.playPlayerJoined();
    }
    this.lastOpponentPresent = Boolean(opponent);

    if (local) {
      this.stage.setLocalShell(local.shellTheme || 'coral');
    }
    if (opponent) {
      const localShell = local?.shellTheme || 'coral';
      let oppShell = opponent.shellTheme || 'cobalt';
      if (oppShell === localShell) {
        oppShell = localShell === 'cobalt' ? 'coral' : 'cobalt';
      }
      this.stage.setOpponentShell(oppShell);
    }

    if (state.phase === 'countdown' && state.countdownValue !== this.lastCountdownVal) {
      this.lastCountdownVal = state.countdownValue;
      this.stage.localToy.stopVictoryCelebration();
      this.stage.opponentToy.stopVictoryCelebration();
      this.sound.playCountdown(state.countdownValue);
    }
    if (state.phase === 'playing' && this.lastPhase === 'countdown') {
      this.sound.playCountdown(0);
    }
    if (state.phase === 'finished' && this.lastPhase === 'playing') {
      this.setPump(0, false);
      this.setPump(1, false);
      if (state.winnerSessionId === mySid) {
        this.sound.playVictory();
        this.stage.localToy.startVictoryCelebration();
      } else if (state.winnerSessionId) {
        this.sound.playDefeat();
        this.stage.opponentToy.startVictoryCelebration();
      }
    }
    this.lastPhase = state.phase;

    const nowMs = performance.now();
    if (local) {
      const rings: RingTransform[] = Array.from(local.rings).map((r) => ({
        x: r.x,
        y: r.y,
        z: r.z,
        qx: r.qx,
        qy: r.qy,
        qz: r.qz,
        qw: r.qw,
        placedPeg: r.placedPeg,
      }));
      this.localBuffer.push({
        timeMs: nowMs,
        rings,
        jetLeft: local.jetLeft,
        jetRight: local.jetRight,
        placedCount: local.placedCount,
      });
    }

    if (opponent) {
      const rings: RingTransform[] = Array.from(opponent.rings).map((r) => ({
        x: r.x,
        y: r.y,
        z: r.z,
        qx: r.qx,
        qy: r.qy,
        qz: r.qz,
        qw: r.qw,
        placedPeg: r.placedPeg,
      }));
      this.opponentBuffer.push({
        timeMs: nowMs,
        rings,
        jetLeft: opponent.jetLeft,
        jetRight: opponent.jetRight,
        placedCount: opponent.placedCount,
      });
    }

    return {
      roomCode: state.roomCode,
      isPrivate: Boolean(state.isPrivate),
      phase: state.phase,
      countdownValue: state.countdownValue,
      elapsedMs: state.elapsedMs,
      targetRings: state.targetRings,
      winnerSessionId: state.winnerSessionId,
      winReason: state.winReason,
      local,
      opponent,
    };
  }

  handleRingPlaced(evt: RingPlacedEvent): void {
    const isMe = evt.sessionId === this.net.getSessionId();
    this.sound.playRingPlaced(evt.placedCount, !isMe);
    const color = RING_COLORS[evt.ringIndex] ?? '#ffd23f';
    if (isMe) {
      this.stage.localToy.spawnCelebrationBurst(evt.pegIndex, color);
    } else {
      this.stage.opponentToy.spawnCelebrationBurst(evt.pegIndex, color);
    }
  }

  setPump(side: PumpSide, pressed: boolean): void {
    const was = this.localHeld[side];
    this.localHeld[side] = pressed;
    this.stage.localToy.setPumpVisual(side, pressed);

    if (pressed && !was && this.latestState?.phase === 'playing') {
      this.localBurst[side] = 1.0;
      this.sound.playPumpPress(side);
    } else if (!pressed && was && this.latestState?.phase === 'playing') {
      this.sound.playPumpRelease();
    }

    if (pressed !== was) {
      this.net.sendPump(side, pressed);
    }
  }

  update(dt: number, nowMs: number): void {
    for (let j = 0; j < 2; j++) {
      this.localBurst[j] = Math.max(this.localBurst[j] * Math.exp(-3.8 * dt), 0);
    }

    const localSample = this.localBuffer.sample(nowMs);
    if (localSample) {
      this.stage.syncLocal(
        localSample.rings,
        Math.max(localSample.jetLeft, this.localBurst[0]),
        Math.max(localSample.jetRight, this.localBurst[1])
      );
    }

    const oppSample = this.opponentBuffer.sample(nowMs);
    if (oppSample) {
      this.stage.syncOpponent(oppSample.rings, oppSample.jetLeft, oppSample.jetRight);
    }
  }

  getLatestSnapshot(): {
    localRings: RingTransform[];
    opponentRings: RingTransform[];
    localPlaced: number;
    opponentPlaced: number;
    phase: string;
    roomCode: string;
    isPrivate: boolean;
    winnerSessionId: string;
    winReason: string;
  } {
    const mySid = this.net.getSessionId();
    const state = this.latestState;
    const players = state ? Array.from(state.players.values()) : [];
    const local = players.find((p) => p.sessionId === mySid);
    const opponent = players.find((p) => p.sessionId !== mySid);
    const mapRings = (p?: PlayerState): RingTransform[] =>
      p
        ? Array.from(p.rings).map((r) => ({
            x: r.x,
            y: r.y,
            z: r.z,
            qx: r.qx,
            qy: r.qy,
            qz: r.qz,
            qw: r.qw,
            placedPeg: r.placedPeg,
          }))
        : [];
    return {
      localRings: mapRings(local),
      opponentRings: mapRings(opponent),
      localPlaced: local?.placedCount ?? 0,
      opponentPlaced: opponent?.placedCount ?? 0,
      phase: state?.phase ?? 'idle',
      roomCode: state?.roomCode ?? '',
      isPrivate: state ? Boolean(state.isPrivate) : true,
      winnerSessionId: state?.winnerSessionId ?? '',
      winReason: state?.winReason ?? '',
    };
  }
}
