import { Client, type Room } from '@colyseus/sdk';
import {
  MatchState,
  MSG,
  ROOM_NAME,
  sanitizeRoomCode,
  type CollisionEvent,
  type JoinRoomOptions,
  type NoticeEvent,
  type PongPayload,
  type PumpSide,
  type RingPlacedEvent,
  type RoomLookupResponse,
} from '@waterful/shared/core';

export type ConnectionStatus = 'connected' | 'reconnecting' | 'disconnected' | 'idle';

export interface NetworkCallbacks {
  onStateChange: (state: MatchState) => void;
  onConnectionStatus: (status: ConnectionStatus, detail?: string) => void;
  onRingPlaced: (event: RingPlacedEvent) => void;
  onCollision: (event: CollisionEvent) => void;
  onNotice: (event: NoticeEvent) => void;
  onPing: (rttMs: number) => void;
  onLeaveFinal: (code: number) => void;
}

const SESSION_KEY_TOKEN = 'waterful.reconnect.token';
const SESSION_KEY_CODE = 'waterful.reconnect.code';

export type ServerHealthState = 'checking' | 'waking' | 'online' | 'offline';

let warnedMissingServerUrl = false;
let lastWarmAt = 0;

export function resolveServerHttpUrl(): string {
  const configured = import.meta.env.VITE_SERVER_URL?.trim();
  if (configured) {
    return configured.replace(/\/$/, '').replace(/^ws:/, 'http:').replace(/^wss:/, 'https:');
  }
  const proto = window.location.protocol === 'https:' ? 'https:' : 'http:';
  const host = window.location.hostname;
  if (!warnedMissingServerUrl && proto === 'https:') {
    warnedMissingServerUrl = true;
    console.warn('[Waterful] VITE_SERVER_URL is not configured for this HTTPS origin.');
  }
  return `${proto}//${host}:2567`;
}

export function resolveServerWsUrl(): string {
  const httpUrl = resolveServerHttpUrl();
  return httpUrl.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:');
}

/**
 * High-level multiplayer networking wrapper over @colyseus/sdk 0.18.
 * Handles private room creation, code validation, Quick Match matchmaking,
 * automatic reconnection tokens (surviving drops & brief tab refreshes),
 * and live RTT ping measurement.
 */
export class NetworkClient {
  private client: Client;
  private room: Room<any, MatchState> | null = null;
  private callbacks: NetworkCallbacks;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private lastKnownRtt = 0;

  constructor(callbacks: NetworkCallbacks) {
    this.callbacks = callbacks;
    this.client = new Client(resolveServerWsUrl());
  }

  getRoom(): Room<any, MatchState> | null {
    return this.room;
  }

  getSessionId(): string {
    return this.room?.sessionId ?? '';
  }

  getRoomCode(): string {
    return this.room?.state?.roomCode || this.room?.roomId || '';
  }

  getRttMs(): number {
    return this.lastKnownRtt;
  }

  warmServer(): void {
    const now = Date.now();
    if (now - lastWarmAt < 25_000) return;
    lastWarmAt = now;
    void fetch(`${resolveServerHttpUrl()}/health`, { method: 'GET', mode: 'cors' }).catch(() => {});
  }

  async checkServerHealth(onStatus?: (state: ServerHealthState) => void): Promise<boolean> {
    onStatus?.('checking');
    let wakingNotified = false;
    const wakingTimer = setTimeout(() => {
      wakingNotified = true;
      onStatus?.('waking');
    }, 3000);

    const attempt = async (timeoutMs: number): Promise<boolean> => {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(`${resolveServerHttpUrl()}/health`, { signal: controller.signal });
        return res.ok;
      } catch {
        return false;
      } finally {
        clearTimeout(t);
      }
    };

    try {
      const ok1 = await attempt(22_000);
      if (ok1) {
        onStatus?.('online');
        return true;
      }
      if (!wakingNotified) {
        wakingNotified = true;
        onStatus?.('waking');
      }
      await new Promise((r) => setTimeout(r, 2500));
      const ok2 = await attempt(22_000);
      onStatus?.(ok2 ? 'online' : 'offline');
      return ok2;
    } finally {
      clearTimeout(wakingTimer);
    }
  }

  async checkRoomCode(rawCode: string): Promise<RoomLookupResponse> {
    const code = sanitizeRoomCode(rawCode);
    if (!code) {
      return {
        exists: false,
        code: String(rawCode || '').toUpperCase().slice(0, 12),
        joinable: false,
        reason: 'Room codes are 6 letters/numbers.',
      };
    }
    const res = await fetch(`${resolveServerHttpUrl()}/api/rooms/${encodeURIComponent(code)}?quiet=1`);
    const data = (await res.json()) as RoomLookupResponse;
    return data;
  }

  async createPrivateMatch(options: JoinRoomOptions): Promise<Room<any, MatchState>> {
    await this.leaveInternal();
    const room = await this.client.create<any, MatchState>(
      ROOM_NAME,
      { ...options, isPrivate: true },
      MatchState
    );
    this.attachRoom(room);
    return room;
  }

  async joinByCode(rawCode: string, options: JoinRoomOptions): Promise<Room<any, MatchState>> {
    const code = sanitizeRoomCode(rawCode);
    if (!code) {
      throw new Error('Please enter a valid 6-character room code.');
    }

    const check = await this.checkRoomCode(code);
    if (!check.exists) {
      throw new Error(check.reason || 'Room not found or expired.');
    }
    if (check.full) {
      throw new Error('This room is already full (2/2 players).');
    }
    if (!check.joinable) {
      throw new Error(check.reason || 'This match is already in progress.');
    }

    await this.leaveInternal();
    const room = await this.client.joinById<any, MatchState>(code, options, MatchState);
    this.attachRoom(room);
    return room;
  }

  async quickMatch(options: JoinRoomOptions): Promise<Room<any, MatchState>> {
    await this.leaveInternal();
    const room = await this.client.joinOrCreate<any, MatchState>(
      ROOM_NAME,
      { ...options, isPrivate: false },
      MatchState
    );
    this.attachRoom(room);
    return room;
  }

  async tryReconnectFromSession(): Promise<Room<any, MatchState> | null> {
    const token = this.readSession(SESSION_KEY_TOKEN);
    if (!token) return null;
    try {
      const room = await this.client.reconnect<MatchState>(token, MatchState);
      this.attachRoom(room);
      return room;
    } catch {
      this.clearReconnectSession();
      return null;
    }
  }

  getSavedReconnectCode(): string {
    return this.readSession(SESSION_KEY_CODE) || '';
  }

  private attachRoom(room: Room<any, MatchState>): void {
    this.room = room;
    this.saveReconnectSession(room.reconnectionToken, room.roomId);
    this.callbacks.onConnectionStatus('connected');

    // Configure automatic reconnection tuned to the server's 25s grace window
    room.reconnection.maxRetries = 10;
    room.reconnection.delay = 400;
    room.reconnection.maxDelay = 2500;

    room.onStateChange((state) => {
      if (state.roomCode) {
        this.saveReconnectSession(room.reconnectionToken, state.roomCode);
      }
      this.callbacks.onStateChange(state);
    });

    // If the initial state snapshot arrived before attachRoom registered listeners, emit immediately
    if (room.state && room.state.roomCode) {
      this.saveReconnectSession(room.reconnectionToken, room.state.roomCode);
      this.callbacks.onStateChange(room.state);
    }

    room.onMessage(MSG.RING_PLACED, (evt: RingPlacedEvent) => {
      this.callbacks.onRingPlaced(evt);
    });

    room.onMessage(MSG.COLLISION, (evt: CollisionEvent) => {
      this.callbacks.onCollision(evt);
    });

    room.onMessage(MSG.NOTICE, (evt: NoticeEvent) => {
      this.callbacks.onNotice(evt);
    });

    room.onMessage(MSG.PONG, (payload: PongPayload) => {
      const rtt = Math.max(0, Math.round(performance.now() - payload.clientTime));
      this.lastKnownRtt = rtt;
      this.callbacks.onPing(rtt);
    });

    room.onDrop((code) => {
      this.callbacks.onConnectionStatus('reconnecting', `Connection lost (${code}) — reconnecting...`);
    });

    room.onReconnect(() => {
      this.saveReconnectSession(room.reconnectionToken, room.roomId);
      this.callbacks.onConnectionStatus('connected');
    });

    room.onLeave((code) => {
      this.stopPing();
      if (this.room === room) {
        this.room = null;
        this.clearReconnectSession();
        this.callbacks.onConnectionStatus('idle');
        this.callbacks.onLeaveFinal(code);
      }
    });

    this.startPing();
  }

  private startPing(): void {
    this.stopPing();
    const send = () => {
      if (!this.room) return;
      try {
        this.room.send(MSG.PING, { clientTime: performance.now() });
      } catch {
        // Ignore while socket is reconnecting
      }
    };
    send();
    this.pingTimer = setInterval(send, 2500);
  }

  private stopPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  sendPump(side: PumpSide, pressed: boolean): void {
    if (!this.room) return;
    try {
      this.room.send(MSG.PUMP, { side, pressed });
    } catch {
      // Ignore while socket drops briefly
    }
  }

  setReady(ready: boolean): void {
    if (!this.room) return;
    try {
      this.room.send(MSG.READY, { ready });
    } catch {
      // Ignore
    }
  }

  requestRematch(): void {
    if (!this.room) return;
    try {
      this.room.send(MSG.REMATCH, {});
    } catch {
      // Ignore
    }
  }

  forfeit(): void {
    if (!this.room) return;
    try {
      this.room.send(MSG.FORFEIT, {});
    } catch {
      // Ignore
    }
  }

  async leave(): Promise<void> {
    this.clearReconnectSession();
    await this.leaveInternal();
    this.callbacks.onConnectionStatus('idle');
  }

  private async leaveInternal(): Promise<void> {
    this.stopPing();
    if (!this.room) return;
    const old = this.room;
    this.room = null;
    old.reconnection.maxRetries = 0;
    try {
      await old.leave(true);
    } catch {
      // Already closed
    }
  }

  private saveReconnectSession(token: string, code: string): void {
    try {
      if (token) sessionStorage.setItem(SESSION_KEY_TOKEN, token);
      if (code) sessionStorage.setItem(SESSION_KEY_CODE, code);
    } catch {
      // Ignore privacy mode
    }
  }

  private readSession(key: string): string | null {
    try {
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  }

  private clearReconnectSession(): void {
    try {
      sessionStorage.removeItem(SESSION_KEY_TOKEN);
      sessionStorage.removeItem(SESSION_KEY_CODE);
    } catch {
      // Ignore
    }
  }
}
