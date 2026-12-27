import { DifficultyId, MAX_NICKNAME_LENGTH, sanitizeNickname } from '@waterful/shared/core';

export interface PlayerIdentity {
  playerId: string;
  nickname: string;
  avatarSeed: number;
  shellTheme: string;
  muted: boolean;
  masterVolume: number;
  sfxVolume: number;
  ambienceVolume: number;
  bestTimes: Partial<Record<DifficultyId, number>>;
}

const STORAGE_KEY = 'waterful.profile.v1';

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `wf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function clamp01(v: unknown, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(0, Math.min(1, v));
}

function defaultIdentity(): PlayerIdentity {
  const seed = Math.floor(Math.random() * 90000) + 1000;
  return {
    playerId: randomId(),
    nickname: '',
    avatarSeed: seed,
    shellTheme: 'coral',
    muted: false,
    masterVolume: 0.85,
    sfxVolume: 0.85,
    ambienceVolume: 0.45,
    bestTimes: {},
  };
}

export function loadIdentity(): PlayerIdentity {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultIdentity();
    const parsed = JSON.parse(raw) as Partial<PlayerIdentity> & { volume?: number };
    const base = defaultIdentity();
    return {
      playerId: typeof parsed.playerId === 'string' && parsed.playerId.length > 4 ? parsed.playerId : base.playerId,
      nickname: typeof parsed.nickname === 'string' ? sanitizeNickname(parsed.nickname, '').slice(0, MAX_NICKNAME_LENGTH) : '',
      avatarSeed: typeof parsed.avatarSeed === 'number' && Number.isFinite(parsed.avatarSeed) ? parsed.avatarSeed : base.avatarSeed,
      shellTheme: typeof parsed.shellTheme === 'string' ? parsed.shellTheme : base.shellTheme,
      muted: Boolean(parsed.muted),
      masterVolume: clamp01(parsed.masterVolume ?? parsed.volume, base.masterVolume),
      sfxVolume: clamp01(parsed.sfxVolume, base.sfxVolume),
      ambienceVolume: clamp01(parsed.ambienceVolume, base.ambienceVolume),
      bestTimes: typeof parsed.bestTimes === 'object' && parsed.bestTimes ? parsed.bestTimes : {},
    };
  } catch {
    return defaultIdentity();
  }
}

export function saveIdentity(id: PlayerIdentity): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(id));
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

export function effectiveNickname(id: PlayerIdentity): string {
  return id.nickname.trim() || `Player ${String(id.avatarSeed % 1000).padStart(3, '0')}`;
}

export function recordBestTime(id: PlayerIdentity, difficulty: DifficultyId, ms: number): boolean {
  const prev = id.bestTimes[difficulty];
  if (prev === undefined || ms < prev) {
    id.bestTimes[difficulty] = Math.round(ms);
    saveIdentity(id);
    return true;
  }
  return false;
}
