import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { matchMaker } from '@colyseus/core';
import { Client, type Room } from '@colyseus/sdk';
import { CLOSE_CODE_ROOM_EXPIRED, MatchState, MSG, ROOM_NAME } from '@waterful/shared';
import { createWaterfulServer, type WaterfulServerHandle } from '../index.js';
import { roomRegistry } from '../roomCodes.js';
import type { WaterfulRoom } from './WaterfulRoom.js';

let server: WaterfulServerHandle;
let baseUrl: string;
let wsUrl: string;

beforeAll(async () => {
  server = await createWaterfulServer({ port: 0, host: '127.0.0.1', silent: true });
  baseUrl = `http://127.0.0.1:${server.port}`;
  wsUrl = `ws://127.0.0.1:${server.port}`;
}, 20000);

afterAll(async () => {
  await server?.close();
});

function waitFor<T>(fn: () => T | undefined | false, timeoutMs = 8000, stepMs = 40): Promise<T> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      try {
        const res = fn();
        if (res) return resolve(res);
      } catch {
        // retry
      }
      if (Date.now() - start > timeoutMs) {
        return reject(new Error(`waitFor timed out after ${timeoutMs}ms`));
      }
      setTimeout(tick, stepMs);
    };
    tick();
  });
}

describe('WaterfulRoom Authoritative Multiplayer Integration', () => {
  it('health check endpoint reports ok', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.ok).toBe(true);
    const data = (await res.json()) as { status: string; activeRooms: number };
    expect(data.status).toBe('ok');
    expect(typeof data.activeRooms).toBe('number');
  });

  it('private room lifecycle: create, code lookup, join, reject 3rd player, ready gate, isolation, spoof rejection, rematch, cleanup', async () => {
    const clientA = new Client(wsUrl);
    const clientB = new Client(wsUrl);
    const clientC = new Client(wsUrl);

    let roomA: Room<any, MatchState> | null = null;
    let roomB: Room<any, MatchState> | null = null;

    try {
      // 1. Player A creates private room
      roomA = await clientA.create<any, MatchState>(
        ROOM_NAME,
        {
          isPrivate: true,
          nickname: 'NairobiAce',
          playerId: 'p-alice',
          avatarSeed: 12,
        },
        MatchState
      );
      await waitFor(() => roomA?.state?.roomCode);
      const code = roomA.state.roomCode;
      expect(code).toMatch(/^[A-Z2-9]{6}$/);
      expect(roomA.state.isPrivate).toBe(true);
      expect(roomA.state.phase).toBe('waiting');

      // 2. Room lookup API validates room exists and is joinable
      const lookupRes = await fetch(`${baseUrl}/api/rooms/${code}`);
      expect(lookupRes.ok).toBe(true);
      const lookup = (await lookupRes.json()) as { exists: boolean; joinable: boolean; playerCount: number };
      expect(lookup.exists).toBe(true);
      expect(lookup.joinable).toBe(true);
      expect(lookup.playerCount).toBe(1);

      // Invalid room code returns 400 / 404 cleanly
      const badRes = await fetch(`${baseUrl}/api/rooms/ZZZZZZ`);
      expect(badRes.status).toBe(404);

      // 3. Player B joins by room code
      roomB = await clientB.joinById<any, MatchState>(
        code,
        {
          nickname: 'TokyoToss',
          playerId: 'p-bob',
          avatarSeed: 45,
        },
        MatchState
      );
      await waitFor(() => roomA!.state.phase === 'lobby' && roomB!.state.phase === 'lobby');
      expect(roomA.state.players.size).toBe(2);

      // 4. 3rd client is rejected from full 2-player room
      await expect(
        clientC.joinById(code, { nickname: 'Intruder', playerId: 'p-c' })
      ).rejects.toThrow();

      // 5. Ready gate: single ready does NOT start countdown
      roomA.send(MSG.READY, { ready: true });
      await new Promise((r) => setTimeout(r, 250));
      expect(roomA.state.phase).toBe('lobby');

      // 6. Both ready starts synchronized server countdown -> playing
      roomB.send(MSG.READY, { ready: true });
      await waitFor(() => roomA!.state.phase === 'countdown' && roomB!.state.phase === 'countdown');
      await waitFor(() => roomA!.state.phase === 'playing' && roomB!.state.phase === 'playing', 6000);

      // Capture baseline ring positions for B
      const bStartYs = Array.from(roomB.state.players.get(roomB.sessionId)!.rings).map((r) => r.y);
      const aStartYs = Array.from(roomA.state.players.get(roomA.sessionId)!.rings).map((r) => r.y);

      // 7. Send spoofed cheat messages & malformed payloads (must be ignored!)
      roomA.send('claim_win', { winner: roomA.sessionId });
      roomA.send('set_score', { placedCount: 6 });
      roomA.send(MSG.PUMP, { side: 99, pressed: 'hack' });

      // 8. Player A pumps ONLY left & right buttons; Player B does nothing
      roomA.send(MSG.PUMP, { side: 0, pressed: true });
      roomA.send(MSG.PUMP, { side: 1, pressed: true });
      await new Promise((r) => setTimeout(r, 650));
      roomA.send(MSG.PUMP, { side: 0, pressed: false });
      roomA.send(MSG.PUMP, { side: 1, pressed: false });
      await new Promise((r) => setTimeout(r, 200));

      expect(roomA.state.phase).toBe('playing');
      expect(roomA.state.players.get(roomA.sessionId)!.placedCount).toBe(0);

      // Verify strict isolation: A's rings shot UPWARD while B's only settled downward under gravity
      const aAfterYs = Array.from(roomA.state.players.get(roomA.sessionId)!.rings).map((r) => r.y);
      const bAfterYs = Array.from(roomB.state.players.get(roomB.sessionId)!.rings).map((r) => r.y);
      const aMaxUpward = Math.max(...aAfterYs.map((y, i) => y - aStartYs[i]));
      const bMaxUpward = Math.max(...bAfterYs.map((y, i) => y - bStartYs[i]));
      expect(aMaxUpward).toBeGreaterThan(0.5);
      // B only experiences small elastic floor bounce (< 0.15) under gravity, never jet lift
      expect(bMaxUpward).toBeLessThan(0.15);

      // 9. Rate limit flood test: 100 rapid pump packets must not crash room
      for (let i = 0; i < 100; i++) {
        roomA.send(MSG.PUMP, { side: (i % 2) as 0 | 1, pressed: i % 2 === 0 });
      }
      await new Promise((r) => setTimeout(r, 150));
      expect(roomA.state.phase).toBe('playing');

      // 10. Forfeit ends match with identical result on both clients
      roomB.send(MSG.FORFEIT, {});
      await waitFor(() => roomA!.state.phase === 'finished' && roomB!.state.phase === 'finished');
      expect(roomA.state.winnerSessionId).toBe(roomA.sessionId);
      expect(roomB.state.winnerSessionId).toBe(roomA.sessionId);
      expect(roomA.state.winReason).toBe('forfeit');

      // 11. Rematch requires both players and resets match cleanly
      roomA.send(MSG.REMATCH, {});
      await new Promise((r) => setTimeout(r, 200));
      expect(roomA.state.phase).toBe('finished');
      roomB.send(MSG.REMATCH, {});
      await waitFor(() => roomA!.state.phase === 'countdown' && roomB!.state.phase === 'countdown');

      // 12. Leaving both clients disposes room & frees room code
      await roomA.leave(true);
      await roomB.leave(true);
      roomA = null;
      roomB = null;
      await waitFor(() => !roomRegistry.get(code), 3000);
    } finally {
      if (roomA) await roomA.leave(true).catch(() => {});
      if (roomB) await roomB.leave(true).catch(() => {});
    }
  }, 25000);

  it('Quick Match pairs two public players into the same room', async () => {
    const clientA = new Client(wsUrl);
    const clientB = new Client(wsUrl);
    let roomA: Room<any, MatchState> | null = null;
    let roomB: Room<any, MatchState> | null = null;

    try {
      roomA = await clientA.joinOrCreate<any, MatchState>(
        ROOM_NAME,
        {
          isPrivate: false,
          nickname: 'Quick1',
        },
        MatchState
      );
      roomB = await clientB.joinOrCreate<any, MatchState>(
        ROOM_NAME,
        {
          isPrivate: false,
          nickname: 'Quick2',
        },
        MatchState
      );
      expect(roomB.roomId).toBe(roomA.roomId);
      await waitFor(() => roomA!.state.phase === 'lobby' && roomB!.state.phase === 'lobby');
      expect(roomA.state.players.size).toBe(2);
    } finally {
      if (roomA) await roomA.leave(true).catch(() => {});
      if (roomB) await roomB.leave(true).catch(() => {});
    }
  }, 15000);

  it('unexpected disconnect holds grace window and allows reconnection via reconnectionToken', async () => {
    const clientA = new Client(wsUrl);
    const clientB = new Client(wsUrl);
    let roomA: Room<any, MatchState> | null = null;
    let roomB: Room<any, MatchState> | null = null;

    try {
      roomA = await clientA.create<any, MatchState>(
        ROOM_NAME,
        { isPrivate: true, nickname: 'Host' },
        MatchState
      );
      await waitFor(() => roomA!.state.roomCode);
      roomB = await clientB.joinById<any, MatchState>(
        roomA.state.roomCode,
        { nickname: 'Guest' },
        MatchState
      );
      await waitFor(() => roomA!.state.phase === 'lobby');

      const token = roomB.reconnectionToken;
      // Disable SDK auto-retry on this test handle so we explicitly test client.reconnect(token)
      roomB.reconnection.maxRetries = 0;
      await roomB.leave(false); // Unconsented drop

      await waitFor(() => {
        const p = roomA!.state.players.get(roomB!.sessionId);
        return p && p.connected === false;
      });
      // Match must NOT vanish — player B seat is held in grace window
      expect(roomA.state.players.size).toBe(2);

      // Reconnect using saved token
      const reconnectedB = await clientB.reconnect<MatchState>(token, MatchState);
      roomB = reconnectedB;
      await waitFor(() => {
        const p = roomA!.state.players.get(reconnectedB.sessionId);
        return p && p.connected === true;
      });
      expect(reconnectedB.roomId).toBe(roomA.roomId);
    } finally {
      if (roomA) await roomA.leave(true).catch(() => {});
      if (roomB) await roomB.leave(true).catch(() => {});
    }
  }, 15000);

  it('server-authoritative physical ring placement scores and declares winner identically to both clients', async () => {
    const prevTarget = process.env.WATERFUL_TARGET_RINGS;
    process.env.WATERFUL_TARGET_RINGS = '1';

    const clientA = new Client(wsUrl);
    const clientB = new Client(wsUrl);
    let roomA: Room<any, MatchState> | null = null;
    let roomB: Room<any, MatchState> | null = null;
    let placedEventA: { sessionId: string; placedCount: number } | null = null;
    let placedEventB: { sessionId: string; placedCount: number } | null = null;

    try {
      roomA = await clientA.create<any, MatchState>(
        ROOM_NAME,
        { isPrivate: true, nickname: 'WinnerA' },
        MatchState
      );
      await waitFor(() => roomA!.state.roomCode);
      const code = roomA.state.roomCode;

      roomB = await clientB.joinById<any, MatchState>(code, { nickname: 'RunnerUpB' }, MatchState);

      roomA.onMessage(MSG.RING_PLACED, (e) => {
        placedEventA = e;
      });
      roomB.onMessage(MSG.RING_PLACED, (e) => {
        placedEventB = e;
      });

      await waitFor(() => roomA!.state.phase === 'lobby' && roomB!.state.phase === 'lobby');
      roomA.send(MSG.READY, { ready: true });
      roomB.send(MSG.READY, { ready: true });
      await waitFor(() => roomA!.state.phase === 'playing' && roomB!.state.phase === 'playing', 7000);

      // Use server-internal helper to physically drop ring 0 onto peg 0 inside Player A's simulation
      const serverRoom = matchMaker.getLocalRoomById(code) as unknown as WaterfulRoom;
      expect(serverRoom).toBeTruthy();
      serverRoom.__testDropRingOnPeg(roomA.sessionId, 0, 0);

      // Wait for real Rapier 3D gravity + contact + settle timer to complete authoritatively
      await waitFor(() => roomA!.state.phase === 'finished' && roomB!.state.phase === 'finished', 8000);

      expect(placedEventA).toBeTruthy();
      expect(placedEventB).toBeTruthy();
      expect(placedEventA!.sessionId).toBe(roomA.sessionId);
      expect(placedEventB!.sessionId).toBe(roomA.sessionId);
      expect(placedEventA!.placedCount).toBe(1);

      expect(roomA.state.winReason).toBe('completed');
      expect(roomB.state.winReason).toBe('completed');
      expect(roomA.state.winnerSessionId).toBe(roomA.sessionId);
      expect(roomB.state.winnerSessionId).toBe(roomA.sessionId);
    } finally {
      if (prevTarget === undefined) delete process.env.WATERFUL_TARGET_RINGS;
      else process.env.WATERFUL_TARGET_RINGS = prevTarget;
      if (roomA) await roomA.leave(true).catch(() => {});
      if (roomB) await roomB.leave(true).catch(() => {});
    }
  }, 20000);

  it('rejects duplicate playerId joining the same room in another tab (409)', async () => {
    const clientA = new Client(wsUrl);
    const clientTab2 = new Client(wsUrl);
    let roomA: Room<any, MatchState> | null = null;
    try {
      roomA = await clientA.create<any, MatchState>(
        ROOM_NAME,
        { isPrivate: true, nickname: 'SoloTab', playerId: 'dup-player-123' },
        MatchState
      );
      await waitFor(() => roomA?.state?.roomCode);
      const code = roomA.state.roomCode;

      await expect(
        clientTab2.joinById(code, { nickname: 'SoloTab2', playerId: 'dup-player-123' })
      ).rejects.toThrow();
      expect(roomA.state.players.size).toBe(1);
    } finally {
      if (roomA) await roomA.leave(true).catch(() => {});
    }
  }, 15000);

  it('quiet room lookup (?quiet=1) returns HTTP 200 with exists:false for missing codes', async () => {
    const quietMissing = await fetch(`${baseUrl}/api/rooms/ZZZZZZ?quiet=1`);
    expect(quietMissing.status).toBe(200);
    const quietData = (await quietMissing.json()) as { exists: boolean; joinable: boolean };
    expect(quietData.exists).toBe(false);
    expect(quietData.joinable).toBe(false);

    const quietBad = await fetch(`${baseUrl}/api/rooms/!@?quiet=1`);
    expect(quietBad.status).toBe(200);
    expect(((await quietBad.json()) as { exists: boolean }).exists).toBe(false);

    const loudMissing = await fetch(`${baseUrl}/api/rooms/ZZZZZZ`);
    expect(loudMissing.status).toBe(404);
  });

  it('handles simultaneous Ready clicks cleanly and disposes room when both leave', async () => {
    const clientA = new Client(wsUrl);
    const clientB = new Client(wsUrl);
    let roomA: Room<any, MatchState> | null = null;
    let roomB: Room<any, MatchState> | null = null;
    try {
      roomA = await clientA.create<any, MatchState>(
        ROOM_NAME,
        { isPrivate: true, nickname: 'SyncA', playerId: 'sync-a' },
        MatchState
      );
      await waitFor(() => roomA?.state?.roomCode);
      const code = roomA.state.roomCode;
      roomB = await clientB.joinById<any, MatchState>(
        code,
        { nickname: 'SyncB', playerId: 'sync-b' },
        MatchState
      );
      await waitFor(() => roomA!.state.phase === 'lobby' && roomB!.state.phase === 'lobby');

      // Fire simultaneous Ready commands
      roomA.send(MSG.READY, { ready: true });
      roomB.send(MSG.READY, { ready: true });
      await waitFor(() => roomA!.state.phase === 'countdown' && roomB!.state.phase === 'countdown');

      await Promise.all([roomA.leave(true), roomB.leave(true)]);
      roomA = null;
      roomB = null;
      await waitFor(() => !roomRegistry.get(code), 3000);
    } finally {
      if (roomA) await roomA.leave(true).catch(() => {});
      if (roomB) await roomB.leave(true).catch(() => {});
    }
  }, 15000);

  it('3-player concurrent join race on the same room code admits exactly 2 players', async () => {
    const c1 = new Client(wsUrl);
    const c2 = new Client(wsUrl);
    const c3 = new Client(wsUrl);
    let r1: Room<any, MatchState> | null = null;
    const winners: Room<any, MatchState>[] = [];
    try {
      r1 = await c1.create<any, MatchState>(
        ROOM_NAME,
        { isPrivate: true, nickname: 'HostRace', playerId: 'race-1' },
        MatchState
      );
      await waitFor(() => r1?.state?.roomCode);
      const code = r1.state.roomCode;

      const [res2, res3] = await Promise.allSettled([
        c2.joinById<any, MatchState>(code, { nickname: 'Joiner2', playerId: 'race-2' }, MatchState),
        c3.joinById<any, MatchState>(code, { nickname: 'Joiner3', playerId: 'race-3' }, MatchState),
      ]);

      const fulfilled = [res2, res3].filter(
        (r): r is PromiseFulfilledResult<Room<any, MatchState>> => r.status === 'fulfilled'
      );
      const rejected = [res2, res3].filter((r) => r.status === 'rejected');

      for (const f of fulfilled) winners.push(f.value);
      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);

      await waitFor(() => r1!.state.players.size === 2 && r1!.state.phase === 'lobby');
      const lookup = (await fetch(`${baseUrl}/api/rooms/${code}?quiet=1`).then((r) => r.json())) as {
        full: boolean;
        joinable: boolean;
        playerCount: number;
      };
      expect(lookup.playerCount).toBe(2);
      expect(lookup.full).toBe(true);
      expect(lookup.joinable).toBe(false);
    } finally {
      if (r1) await r1.leave(true).catch(() => {});
      for (const w of winners) await w.leave(true).catch(() => {});
    }
  }, 15000);

  it('idle waiting room expires cleanly via TTL with notice and CLOSE_CODE_ROOM_EXPIRED', async () => {
    const prevTtl = process.env.WAITING_ROOM_TTL_MS;
    process.env.WAITING_ROOM_TTL_MS = '350';
    const client = new Client(wsUrl);
    let room: Room<any, MatchState> | null = null;
    try {
      room = await client.create<any, MatchState>(
        ROOM_NAME,
        { isPrivate: true, nickname: 'LonelyPlayer', playerId: 'ttl-player-1' },
        MatchState
      );
      const notices: string[] = [];
      let leaveCode: number | null = null;
      room.onMessage(MSG.NOTICE, (evt: { message: string }) => {
        notices.push(evt.message);
      });
      room.onLeave((code) => {
        leaveCode = code;
      });
      await waitFor(() => room?.state?.roomCode);
      const code = room.state.roomCode;

      await waitFor(() => leaveCode !== null, 3000, 25);
      expect(leaveCode).toBe(CLOSE_CODE_ROOM_EXPIRED);
      expect(notices.some((m) => /expired|inactivity/i.test(m))).toBe(true);

      await waitFor(() => !roomRegistry.get(code), 3000, 25);
      const lookup = (await fetch(`${baseUrl}/api/rooms/${code}?quiet=1`).then((r) => r.json())) as {
        exists: boolean;
      };
      expect(lookup.exists).toBe(false);
      room = null;
    } finally {
      if (prevTtl === undefined) delete process.env.WAITING_ROOM_TTL_MS;
      else process.env.WAITING_ROOM_TTL_MS = prevTtl;
      if (room) await room.leave(true).catch(() => {});
    }
  }, 15000);

  it('enforces MAX_ROOMS capacity limit (503) cleanly and recovers when a room disposes', async () => {
    const prevMax = process.env.MAX_ROOMS;
    process.env.MAX_ROOMS = '2';
    const c1 = new Client(wsUrl);
    const c2 = new Client(wsUrl);
    const c3 = new Client(wsUrl);
    let r1: Room<any, MatchState> | null = null;
    let r2: Room<any, MatchState> | null = null;
    let r3: Room<any, MatchState> | null = null;
    try {
      r1 = await c1.create<any, MatchState>(
        ROOM_NAME,
        { isPrivate: false, nickname: 'Cap1', playerId: 'cap-1' },
        MatchState
      );
      r2 = await c2.create<any, MatchState>(
        ROOM_NAME,
        { isPrivate: true, nickname: 'Cap2', playerId: 'cap-2' },
        MatchState
      );
      await waitFor(() => r1?.state?.roomCode && r2?.state?.roomCode);

      const healthFull = (await fetch(`${baseUrl}/health`).then((r) => r.json())) as {
        activeRooms: number;
        maxRooms: number;
        playersOnline: number;
        waitingPublicRooms: number;
        maxPlayers: number;
      };
      expect(healthFull.activeRooms).toBe(2);
      expect(healthFull.maxRooms).toBe(2);
      expect(healthFull.playersOnline).toBe(2);
      expect(healthFull.waitingPublicRooms).toBe(1);
      expect(healthFull.maxPlayers).toBe(4);

      await expect(
        c3.create<any, MatchState>(
          ROOM_NAME,
          { isPrivate: true, nickname: 'Cap3', playerId: 'cap-3' },
          MatchState
        )
      ).rejects.toThrow();

      // Existing rooms stay healthy; freeing one room allows new creation
      const code1 = r1.state.roomCode;
      await r1.leave(true);
      r1 = null;
      await waitFor(() => !roomRegistry.get(code1), 3000, 25);

      r3 = await c3.create<any, MatchState>(
        ROOM_NAME,
        { isPrivate: true, nickname: 'Cap3Retry', playerId: 'cap-3' },
        MatchState
      );
      await waitFor(() => r3?.state?.roomCode);
      expect(roomRegistry.size()).toBe(2);
    } finally {
      if (prevMax === undefined) delete process.env.MAX_ROOMS;
      else process.env.MAX_ROOMS = prevMax;
      if (r1) await r1.leave(true).catch(() => {});
      if (r2) await r2.leave(true).catch(() => {});
      if (r3) await r3.leave(true).catch(() => {});
    }
  }, 15000);
});
