import { MAX_NICKNAME_LENGTH, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from './constants.js';

export type MatchPhase = 'waiting' | 'lobby' | 'countdown' | 'playing' | 'finished';
export type WinReason = '' | 'completed' | 'forfeit' | 'disconnect' | 'draw';
export type PumpSide = 0 | 1;

// Client -> Server message names
export const MSG = {
  PUMP: 'pump',
  READY: 'ready',
  REMATCH: 'rematch',
  FORFEIT: 'forfeit',
  PING: 'ping',
  PONG: 'pong',
  RING_PLACED: 'ring_placed',
  COLLISION: 'collision',
  NOTICE: 'notice',
} as const;

export interface PumpPayload {
  side: PumpSide;
  pressed: boolean;
}

export interface ReadyPayload {
  ready: boolean;
}

export interface PingPayload {
  clientTime: number;
}

export interface PongPayload {
  clientTime: number;
  serverTime: number;
}

export interface RingPlacedEvent {
  sessionId: string;
  ringIndex: number;
  pegIndex: number;
  placedCount: number;
  elapsedMs: number;
}

export interface CollisionEvent {
  sessionId: string;
  intensity: number;
}

export interface NoticeEvent {
  kind: 'info' | 'warning' | 'error';
  message: string;
}

export interface RoomLookupResponse {
  exists: boolean;
  code: string;
  roomId?: string;
  isPrivate?: boolean;
  phase?: MatchPhase;
  playerCount?: number;
  maxClients?: number;
  full?: boolean;
  joinable?: boolean;
  reason?: string;
}

export interface JoinRoomOptions {
  playerId?: string;
  nickname?: string;
  avatarSeed?: number;
  shellTheme?: string;
  isPrivate?: boolean;
  roomCode?: string;
}

export function isValidPumpPayload(value: unknown): value is PumpPayload {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (v.side === 0 || v.side === 1) && typeof v.pressed === 'boolean';
}

export function isValidReadyPayload(value: unknown): value is ReadyPayload {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.ready === 'boolean';
}

export function isValidPingPayload(value: unknown): value is PingPayload {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.clientTime === 'number' && Number.isFinite(v.clientTime);
}

export function sanitizeNickname(raw: unknown, fallback = 'Player'): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NICKNAME_LENGTH);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function sanitizePlayerId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

export function sanitizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const upper = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (upper.length !== ROOM_CODE_LENGTH) return '';
  for (const ch of upper) {
    if (!ROOM_CODE_ALPHABET.includes(ch)) return '';
  }
  return upper;
}

export function sanitizeAvatarSeed(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 1;
  return Math.abs(Math.floor(raw)) % 100000;
}

export function formatTime(ms: number): string {
  const safe = Math.max(0, ms);
  const totalSec = safe / 1000;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins > 0) {
    return `${mins}:${secs.toFixed(1).padStart(4, '0')}`;
  }
  return `${secs.toFixed(1)}s`;
}
