import { CloseCode, Room, ServerError, type Client } from '@colyseus/core';
import {
  CLOSE_CODE_ROOM_EXPIRED,
  COUNTDOWN_SEC,
  FINISHED_ROOM_TTL_MS,
  FIXED_DT,
  MatchState,
  MSG,
  PlayerState,
  RECONNECT_GRACE_SEC,
  RING_COUNT,
  SERVER_PATCH_RATE_MS,
  SHELL_THEMES,
  ToySimulation,
  WAITING_ROOM_TTL_MS,
  createInitialRingArray,
  isValidPingPayload,
  isValidPumpPayload,
  isValidReadyPayload,
  sanitizeAvatarSeed,
  sanitizePlayerId,
  sanitizeNickname,
  type JoinRoomOptions,
  type NoticeEvent,
  type RingPlacedEvent,
  type WinReason,
} from '@waterful/shared';
import { RateLimiter } from '../rateLimiter.js';
import { roomRegistry } from '../roomCodes.js';

function getServerTargetRings(): number {
  const raw = Number(process.env.WATERFUL_TARGET_RINGS);
  if (Number.isInteger(raw) && raw >= 1 && raw <= RING_COUNT) return raw;
  return RING_COUNT;
}

function getTtlMs(envName: 'WAITING_ROOM_TTL_MS' | 'FINISHED_ROOM_TTL_MS', fallback: number): number {
  const raw = Number(process.env[envName]);
  return Number.isFinite(raw) && raw >= 200 ? raw : fallback;
}

export const serverStats = {
  totalMatchesStarted: 0,
  totalMatchesCompleted: 0,
};

function logEvent(roomId: string, event: string, extra?: Record<string, unknown>): void {
  const payload = {
    ts: new Date().toISOString(),
    roomId,
    event,
    ...(extra ?? {}),
  };
  console.log(JSON.stringify(payload));
}

function validShellTheme(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && SHELL_THEMES.some((t) => t.id === raw)) return raw;
  return fallback;
}

/**
 * Authoritative multiplayer room for Project Waterful.
 *
 * Each room holds at most 2 players and runs TWO completely independent
 * Rapier 3D ToySimulation instances at a fixed 60 Hz timestep governed by
 * the same server match clock. Clients send only validated pump/ready/rematch
 * inputs; clients can NEVER set positions, scores, placement, or winners.
 */
export class WaterfulRoom extends Room<{ state: MatchState }> {
  override maxClients = 2;
  override patchRate = SERVER_PATCH_RATE_MS;
  override autoDispose = true;

  private simulations = new Map<string, ToySimulation>();
  private rateLimiter = new RateLimiter();
  private simTimer: ReturnType<typeof setInterval> | null = null;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private ttlTimer: ReturnType<typeof setTimeout> | null = null;
  private roomCode = '';
  private targetRings = RING_COUNT;
  private lastCollisionSent = new Map<string, number>();

  override onCreate(options: JoinRoomOptions = {}): void {
    const maxRooms = Number(process.env.MAX_ROOMS) || 40;
    if (roomRegistry.size() >= maxRooms) {
      throw new ServerError(503, 'Server is at room capacity. Please try again shortly.');
    }

    this.targetRings = getServerTargetRings();
    const isPrivate = Boolean(options.isPrivate);

    // Assign short, shareable room code as roomId for private matches
    const code = roomRegistry.generateCode();
    this.roomCode = code;
    this.roomId = code;

    if (isPrivate) {
      void this.setPrivate(true);
    }

    const state = new MatchState();
    state.roomCode = code;
    state.isPrivate = isPrivate;
    state.phase = 'waiting';
    state.targetRings = this.targetRings;
    this.state = state;

    roomRegistry.register({
      code,
      roomId: this.roomId,
      isPrivate,
      phase: 'waiting',
      playerCount: 0,
      maxClients: this.maxClients,
      createdAt: Date.now(),
    });

    this.setMetadata({
      roomCode: code,
      isPrivate,
      phase: 'waiting',
    });

    this.registerMessageHandlers();
    this.armIdleTtl(getTtlMs('WAITING_ROOM_TTL_MS', WAITING_ROOM_TTL_MS));

    logEvent(this.roomId, 'room_created', { isPrivate, targetRings: this.targetRings });
  }

  private registerMessageHandlers(): void {
    this.onMessage(MSG.PUMP, (client, raw) => {
      if (!this.rateLimiter.allow(`${client.sessionId}:pump`, 60, 1000)) return;
      if (!isValidPumpPayload(raw)) return;
      if (this.state.phase !== 'playing') return;

      const player = this.state.players.get(client.sessionId);
      const sim = this.simulations.get(client.sessionId);
      if (!player || !sim || !player.connected) return;

      // Strict per-client isolation: only mutate THIS client's simulation
      sim.setPump(raw.side, raw.pressed);
      if (raw.side === 0) player.pumpLeft = raw.pressed;
      else player.pumpRight = raw.pressed;
    });

    this.onMessage(MSG.READY, (client, raw) => {
      if (!this.rateLimiter.allow(`${client.sessionId}:ready`, 8, 1000)) return;
      if (!isValidReadyPayload(raw)) return;
      if (this.state.phase !== 'lobby' && this.state.phase !== 'waiting') return;

      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      player.ready = raw.ready;
      this.checkBothReady();
    });

    this.onMessage(MSG.REMATCH, (client) => {
      if (!this.rateLimiter.allow(`${client.sessionId}:rematch`, 5, 1000)) return;
      if (this.state.phase !== 'finished') return;

      const player = this.state.players.get(client.sessionId);
      if (!player || !player.connected) return;
      player.rematchRequested = true;

      const players = [...this.state.players.values()];
      if (players.length === 2 && players.every((p) => p.connected && p.rematchRequested)) {
        logEvent(this.roomId, 'rematch_started');
        this.startCountdown();
      }
    });

    this.onMessage(MSG.FORFEIT, (client) => {
      if (!this.rateLimiter.allow(`${client.sessionId}:forfeit`, 5, 1000)) return;
      if (this.state.phase !== 'playing' && this.state.phase !== 'countdown') return;

      const opponent = [...this.state.players.values()].find((p) => p.sessionId !== client.sessionId);
      logEvent(this.roomId, 'player_forfeit', { sessionId: client.sessionId });
      this.finishMatch(opponent?.sessionId ?? '', 'forfeit');
    });

    this.onMessage(MSG.PING, (client, raw) => {
      if (!this.rateLimiter.allow(`${client.sessionId}:ping`, 15, 1000)) return;
      if (!isValidPingPayload(raw)) return;
      client.send(MSG.PONG, { clientTime: raw.clientTime, serverTime: Date.now() });
    });

    // Catch-all: reject/ignore spoofed or unknown messages without crashing room
    this.onMessage('*', (client, type) => {
      logEvent(this.roomId, 'ignored_unknown_message', {
        sessionId: client.sessionId,
        type: String(type),
      });
    });
  }

  override onJoin(client: Client, options: JoinRoomOptions = {}): void {
    const incomingPlayerId = sanitizePlayerId(options.playerId);
    if (incomingPlayerId) {
      const duplicate = [...this.state.players.values()].find(
        (existing) => existing.playerId === incomingPlayerId
      );
      if (duplicate) {
        logEvent(this.roomId, 'duplicate_join_rejected', {
          sessionId: client.sessionId,
          slot: duplicate.slot,
        });
        throw new ServerError(409, 'You are already in this match in another tab.');
      }
    }

    const usedSlots = new Set([...this.state.players.values()].map((p) => p.slot));
    const slot: 0 | 1 = usedSlots.has(0) ? 1 : 0;

    const p = new PlayerState();
    p.sessionId = client.sessionId;
    p.playerId = incomingPlayerId || client.sessionId;
    p.nickname = sanitizeNickname(options.nickname, `Player ${slot + 1}`);
    p.avatarSeed = sanitizeAvatarSeed(options.avatarSeed ?? (slot === 0 ? 11 : 42));
    p.shellTheme = validShellTheme(options.shellTheme, slot === 0 ? 'coral' : 'cobalt');
    p.slot = slot;
    p.ready = false;
    p.connected = true;
    p.disconnectedUntilMs = 0;
    p.rematchRequested = false;
    p.placedCount = 0;
    p.finishTimeMs = 0;
    p.jetLeft = 0;
    p.jetRight = 0;
    p.pumpLeft = false;
    p.pumpRight = false;
    p.rings = createInitialRingArray();

    // Seed visual ring array with initial physics rest poses
    ToySimulation.INITIAL_RING_POSES.forEach((pose, i) => {
      const r = p.rings[i];
      if (!r) return;
      r.x = pose.x;
      r.y = pose.y;
      r.z = pose.z;
      r.qx = 0;
      r.qy = 0;
      r.qz = 0;
      r.qw = 1;
      r.placedPeg = -1;
    });

    this.state.players.set(client.sessionId, p);
    const count = this.state.players.size;

    if (count === 2) {
      this.state.phase = 'lobby';
      void this.lock();
      this.clearIdleTtl();
      this.setMetadata({ roomCode: this.roomCode, isPrivate: this.state.isPrivate, phase: 'lobby' });
      const notice: NoticeEvent = {
        kind: 'info',
        message: `${p.nickname} joined the match!`,
      };
      this.broadcast(MSG.NOTICE, notice, { except: client });
    } else {
      this.state.phase = 'waiting';
      this.armIdleTtl(getTtlMs('WAITING_ROOM_TTL_MS', WAITING_ROOM_TTL_MS));
    }

    roomRegistry.update(this.roomCode, { phase: this.state.phase, playerCount: count });
    logEvent(this.roomId, 'player_joined', {
      sessionId: client.sessionId,
      nickname: p.nickname,
      slot,
      playerCount: count,
    });
  }

  override async onDrop(client: Client, _code?: number): Promise<void> {
    const player = this.state.players.get(client.sessionId);
    if (!player) return;

    // Release stuck pumps immediately on drop
    player.connected = false;
    player.pumpLeft = false;
    player.pumpRight = false;
    player.disconnectedUntilMs = Date.now() + RECONNECT_GRACE_SEC * 1000;
    const sim = this.simulations.get(client.sessionId);
    if (sim) {
      sim.setPump(0, false);
      sim.setPump(1, false);
    }

    const notice: NoticeEvent = {
      kind: 'warning',
      message: `${player.nickname} disconnected — waiting up to ${RECONNECT_GRACE_SEC}s to reconnect...`,
    };
    this.broadcast(MSG.NOTICE, notice, { except: client });
    logEvent(this.roomId, 'player_dropped', { sessionId: client.sessionId });

    try {
      await this.allowReconnection(client, RECONNECT_GRACE_SEC);
      // Reconnected cleanly inside grace window
      player.connected = true;
      player.disconnectedUntilMs = 0;
      const backNotice: NoticeEvent = {
        kind: 'info',
        message: `${player.nickname} reconnected!`,
      };
      this.broadcast(MSG.NOTICE, backNotice, { except: client });
      logEvent(this.roomId, 'player_reconnected', { sessionId: client.sessionId });
    } catch {
      // Grace period expired — handled cleanly in onLeave
      logEvent(this.roomId, 'player_reconnect_expired', { sessionId: client.sessionId });
    }
  }

  override onLeave(client: Client, code?: number): void {
    const player = this.state.players.get(client.sessionId);
    const consented = code === CloseCode.CONSENTED;
    this.rateLimiter.clearPrefix(`${client.sessionId}:`);

    if (!player) return;
    logEvent(this.roomId, 'player_left', { sessionId: client.sessionId, code, consented });

    const phase = this.state.phase;
    if (phase === 'playing' || phase === 'countdown') {
      const opponent = [...this.state.players.values()].find((p) => p.sessionId !== client.sessionId);
      player.connected = false;
      player.disconnectedUntilMs = 0;
      if (opponent) {
        this.finishMatch(opponent.sessionId, consented ? 'forfeit' : 'disconnect');
      }
      return;
    }

    // In waiting/lobby/finished, remove departing player and allow a new player if waiting
    this.disposeSimulation(client.sessionId);
    this.state.players.delete(client.sessionId);

    const remaining = [...this.state.players.values()];
    if (remaining.length === 1) {
      remaining[0].ready = false;
      remaining[0].rematchRequested = false;
      if (phase === 'lobby') {
        this.state.phase = 'waiting';
        void this.unlock();
        this.setMetadata({ roomCode: this.roomCode, isPrivate: this.state.isPrivate, phase: 'waiting' });
        this.armIdleTtl(getTtlMs('WAITING_ROOM_TTL_MS', WAITING_ROOM_TTL_MS));
      }
    }
    roomRegistry.update(this.roomCode, {
      phase: this.state.phase,
      playerCount: remaining.length,
    });
  }

  private checkBothReady(): void {
    if (this.state.phase !== 'lobby') return;
    const players = [...this.state.players.values()];
    if (players.length === 2 && players.every((p) => p.connected && p.ready)) {
      this.startCountdown();
    }
  }

  private startCountdown(): void {
    this.clearTimers();
    this.clearIdleTtl();
    this.disposeAllSimulations();

    void this.lock();
    this.state.phase = 'countdown';
    this.state.winnerSessionId = '';
    this.state.winReason = '';
    this.state.elapsedMs = 0;
    this.state.serverTick = 0;
    this.state.matchStartMs = 0;
    this.state.countdownEndMs = Date.now() + COUNTDOWN_SEC * 1000;
    this.state.countdownValue = COUNTDOWN_SEC;

    // Shared deterministic seed so both players face identical starting conditions
    const matchSeed = Math.floor(Math.random() * 0xffffffff) >>> 0;

    for (const player of this.state.players.values()) {
      player.ready = true;
      player.rematchRequested = false;
      player.placedCount = 0;
      player.finishTimeMs = 0;
      player.jetLeft = 0;
      player.jetRight = 0;
      player.pumpLeft = false;
      player.pumpRight = false;

      const sim = new ToySimulation({
        seed: matchSeed,
        difficulty: 'classic',
        targetRings: this.targetRings,
        callbacks: {
          onRingPlaced: (ringIndex, pegIndex, placedCount, elapsedMs) => {
            const evt: RingPlacedEvent = {
              sessionId: player.sessionId,
              ringIndex,
              pegIndex,
              placedCount,
              elapsedMs,
            };
            this.broadcast(MSG.RING_PLACED, evt);
          },
          onCollision: (intensity) => {
            const now = Date.now();
            const last = this.lastCollisionSent.get(player.sessionId) ?? 0;
            if (now - last < 110) return;
            this.lastCollisionSent.set(player.sessionId, now);
            const targetClient = this.clients.find((c) => c.sessionId === player.sessionId);
            targetClient?.send(MSG.COLLISION, { sessionId: player.sessionId, intensity });
          },
        },
      });
      this.simulations.set(player.sessionId, sim);
      this.syncPlayerFromSim(player, sim);
    }

    this.setMetadata({ roomCode: this.roomCode, isPrivate: this.state.isPrivate, phase: 'countdown' });
    roomRegistry.update(this.roomCode, { phase: 'countdown', playerCount: this.state.players.size });

    this.countdownTimer = setInterval(() => {
      const remainingMs = this.state.countdownEndMs - Date.now();
      const val = Math.max(0, Math.ceil(remainingMs / 1000));
      this.state.countdownValue = val;
      if (remainingMs <= 0) {
        if (this.countdownTimer) {
          clearInterval(this.countdownTimer);
          this.countdownTimer = null;
        }
        this.startPlaying();
      }
    }, 100);

    logEvent(this.roomId, 'countdown_started', { matchSeed });
  }

  private startPlaying(): void {
    this.state.phase = 'playing';
    this.state.countdownValue = 0;
    this.state.matchStartMs = Date.now();
    serverStats.totalMatchesStarted++;
    this.setMetadata({ roomCode: this.roomCode, isPrivate: this.state.isPrivate, phase: 'playing' });
    roomRegistry.update(this.roomCode, { phase: 'playing', playerCount: this.state.players.size });

    // Authoritative fixed 60 Hz dual-simulation tick
    this.simTimer = setInterval(() => {
      this.stepSimulationTick();
    }, FIXED_DT * 1000);

    logEvent(this.roomId, 'match_started');
  }

  private stepSimulationTick(): void {
    if (this.state.phase !== 'playing') return;

    this.state.serverTick++;
    const finishers: PlayerState[] = [];

    for (const player of this.state.players.values()) {
      const sim = this.simulations.get(player.sessionId);
      if (!sim) continue;
      sim.step(FIXED_DT);
      this.syncPlayerFromSim(player, sim);

      if (sim.isCompleted()) {
        player.finishTimeMs = sim.getFinishTimeMs();
        finishers.push(player);
      }
    }

    this.state.elapsedMs = this.state.serverTick * FIXED_DT * 1000;

    if (finishers.length === 1) {
      this.finishMatch(finishers[0].sessionId, 'completed');
    } else if (finishers.length > 1) {
      // Deterministic tie-breaker: compare exact sub-tick authoritative finishTimeMs
      finishers.sort((a, b) => a.finishTimeMs - b.finishTimeMs);
      if (Math.abs(finishers[0].finishTimeMs - finishers[1].finishTimeMs) < 0.001) {
        this.finishMatch('', 'draw');
      } else {
        this.finishMatch(finishers[0].sessionId, 'completed');
      }
    }
  }

  private syncPlayerFromSim(player: PlayerState, sim: ToySimulation): void {
    const snap = sim.getSnapshot();
    player.jetLeft = snap.jetLeft;
    player.jetRight = snap.jetRight;
    player.placedCount = snap.placedCount;
    if (snap.finishTimeMs > 0) player.finishTimeMs = snap.finishTimeMs;

    for (let i = 0; i < snap.rings.length; i++) {
      const src = snap.rings[i];
      const dst = player.rings[i];
      if (!dst) continue;
      dst.x = src.x;
      dst.y = src.y;
      dst.z = src.z;
      dst.qx = src.qx;
      dst.qy = src.qy;
      dst.qz = src.qz;
      dst.qw = src.qw;
      dst.placedPeg = src.placedPeg;
    }
  }

  private finishMatch(winnerSessionId: string, reason: WinReason): void {
    if (this.state.phase === 'finished') return;
    this.clearTimers();

    this.state.phase = 'finished';
    this.state.winnerSessionId = winnerSessionId;
    this.state.winReason = reason;
    serverStats.totalMatchesCompleted++;

    for (const player of this.state.players.values()) {
      player.pumpLeft = false;
      player.pumpRight = false;
      player.ready = false;
      player.rematchRequested = false;
      const sim = this.simulations.get(player.sessionId);
      if (sim) {
        sim.setPump(0, false);
        sim.setPump(1, false);
      }
    }

    this.setMetadata({ roomCode: this.roomCode, isPrivate: this.state.isPrivate, phase: 'finished' });
    roomRegistry.update(this.roomCode, { phase: 'finished', playerCount: this.state.players.size });
    this.armIdleTtl(getTtlMs('FINISHED_ROOM_TTL_MS', FINISHED_ROOM_TTL_MS));

    logEvent(this.roomId, 'match_finished', {
      winnerSessionId,
      reason,
      elapsedMs: Math.round(this.state.elapsedMs),
    });
  }

  /**
   * Server-internal test helper exposed ONLY on room instance (never via client message)
   * so automated tests can deterministically trigger an authoritative ring drop without waiting minutes.
   */
  public __testDropRingOnPeg(sessionId: string, ringIndex: number, pegIndex: 0 | 1): void {
    const sim = this.simulations.get(sessionId);
    if (!sim) throw new Error(`No simulation for session ${sessionId}`);
    sim.setRingPoseForTest(ringIndex, { x: pegIndex === 0 ? -1.15 : 1.15, y: 3.7, z: 0 });
  }

  private clearTimers(): void {
    if (this.simTimer) {
      clearInterval(this.simTimer);
      this.simTimer = null;
    }
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  private armIdleTtl(ms: number): void {
    this.clearIdleTtl();
    this.ttlTimer = setTimeout(() => {
      const notice: NoticeEvent = {
        kind: 'warning',
        message:
          this.state.phase === 'finished'
            ? 'Match room closed after inactivity.'
            : 'Room expired after inactivity with no opponent.',
      };
      this.broadcast(MSG.NOTICE, notice);
      logEvent(this.roomId, 'room_ttl_expired');
      void this.disconnect(CLOSE_CODE_ROOM_EXPIRED);
    }, ms);
  }

  private clearIdleTtl(): void {
    if (this.ttlTimer) {
      clearTimeout(this.ttlTimer);
      this.ttlTimer = null;
    }
  }

  private disposeSimulation(sessionId: string): void {
    const sim = this.simulations.get(sessionId);
    if (sim) {
      sim.dispose();
      this.simulations.delete(sessionId);
    }
  }

  private disposeAllSimulations(): void {
    for (const sim of this.simulations.values()) {
      sim.dispose();
    }
    this.simulations.clear();
  }

  override onUncaughtException(error: Error, methodName: string): void {
    logEvent(this.roomId, 'room_exception', {
      method: methodName,
      message: error?.message ?? String(error),
    });
  }

  override onDispose(): void {
    this.clearTimers();
    this.clearIdleTtl();
    this.disposeAllSimulations();
    if (this.roomCode) {
      roomRegistry.remove(this.roomCode);
    }
    logEvent(this.roomId, 'room_disposed');
  }
}
