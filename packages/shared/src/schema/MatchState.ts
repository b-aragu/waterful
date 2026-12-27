import { ArraySchema, schema, t, type SchemaType } from '@colyseus/schema';
import { RING_COUNT } from '../constants.js';
import type { MatchPhase, WinReason } from '../protocol.js';

export const RingState = schema(
  {
    x: t.float32().default(0),
    y: t.float32().default(0),
    z: t.float32().default(0),
    qx: t.float32().default(0),
    qy: t.float32().default(0),
    qz: t.float32().default(0),
    qw: t.float32().default(1),
    placedPeg: t.int8().default(-1),
  },
  'RingState'
);
export type RingState = SchemaType<typeof RingState>;

export const PlayerState = schema(
  {
    sessionId: t.string().default(''),
    playerId: t.string().default(''),
    nickname: t.string().default('Player'),
    avatarSeed: t.uint32().default(1),
    shellTheme: t.string().default('coral'),
    slot: t.uint8().default(0),
    ready: t.boolean().default(false),
    connected: t.boolean().default(true),
    disconnectedUntilMs: t.float64().default(0),
    rematchRequested: t.boolean().default(false),
    placedCount: t.uint8().default(0),
    finishTimeMs: t.float64().default(0),
    jetLeft: t.float32().default(0),
    jetRight: t.float32().default(0),
    pumpLeft: t.boolean().default(false),
    pumpRight: t.boolean().default(false),
    rings: t.array(RingState),
  },
  'PlayerState'
);
export type PlayerState = SchemaType<typeof PlayerState>;

export const MatchState = schema(
  {
    roomCode: t.string().default(''),
    isPrivate: t.boolean().default(false),
    phase: t.string<MatchPhase>().default('waiting'),
    countdownEndMs: t.float64().default(0),
    countdownValue: t.int8().default(0),
    matchStartMs: t.float64().default(0),
    elapsedMs: t.float64().default(0),
    winnerSessionId: t.string().default(''),
    winReason: t.string<WinReason>().default(''),
    serverTick: t.uint32().default(0),
    targetRings: t.uint8().default(RING_COUNT),
    players: t.map(PlayerState),
  },
  'MatchState'
);
export type MatchState = SchemaType<typeof MatchState>;

export function createInitialRingArray(): ArraySchema<RingState> {
  const arr = new ArraySchema<RingState>();
  for (let i = 0; i < RING_COUNT; i++) {
    arr.push(new RingState());
  }
  return arr;
}
