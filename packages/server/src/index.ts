import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { Server, matchMaker } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import {
  GAME_VERSION,
  ROOM_NAME,
  initRapier,
  sanitizeRoomCode,
  type RoomLookupResponse,
} from '@waterful/shared';
import { roomRegistry } from './roomCodes.js';
import { serverStats, WaterfulRoom } from './rooms/WaterfulRoom.js';

export interface WaterfulServerHandle {
  app: express.Express;
  httpServer: http.Server;
  gameServer: Server;
  port: number;
  close: () => Promise<void>;
}

function buildAllowedOrigins(): string[] | '*' {
  const raw = process.env.CORS_ORIGIN?.trim();
  if (!raw || raw === '*') return '*';
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function getMaxRooms(): number {
  const n = Number(process.env.MAX_ROOMS);
  return Number.isInteger(n) && n > 0 ? n : 40;
}

/**
 * Reusable factory that boots Rapier WASM, configures Express health/room APIs,
 * and starts the Colyseus 0.18 authoritative game server.
 */
export async function createWaterfulServer(options?: {
  port?: number;
  host?: string;
  silent?: boolean;
}): Promise<WaterfulServerHandle> {
  await initRapier();

  const port = options?.port ?? Number(process.env.PORT || 2567);
  const host = options?.host ?? (process.env.HOST || '0.0.0.0');
  const origins = buildAllowedOrigins();

  matchMaker.controller.standardHttpStatus = true;
  matchMaker.controller.getCorsHeaders = (headers: Headers): Record<string, string> => {
    const reqOrigin = headers.get('origin') || '';
    if (origins === '*') {
      return {
        'Access-Control-Allow-Origin': reqOrigin || '*',
      };
    }
    const allowed = origins.includes(reqOrigin) ? reqOrigin : origins[0] || '';
    return {
      'Access-Control-Allow-Origin': allowed,
      Vary: 'Origin',
    };
  };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(cors({ origin: origins, credentials: true }));
  app.use(express.json({ limit: '64kb' }));

  app.get('/health', (_req, res) => {
    const mem = process.memoryUsage();
    const currentMaxRooms = getMaxRooms();
    const stats = roomRegistry.getStats();
    res.json({
      status: 'ok',
      version: GAME_VERSION,
      uptimeSec: Math.round(process.uptime()),
      activeRooms: stats.activeRooms,
      maxRooms: currentMaxRooms,
      playersOnline: stats.playersOnline,
      waitingPublicRooms: stats.waitingPublicRooms,
      maxPlayers: currentMaxRooms * 2,
      totalMatchesStarted: serverStats.totalMatchesStarted,
      totalMatchesCompleted: serverStats.totalMatchesCompleted,
      memoryRssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
      heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
      nodeVersion: process.version,
      timestamp: Date.now(),
    });
  });

  app.get('/api/rooms/:code', (req, res) => {
    const quiet = req.query.quiet === '1';
    const code = sanitizeRoomCode(req.params.code);
    if (!code) {
      const body: RoomLookupResponse = {
        exists: false,
        code: String(req.params.code || '').toUpperCase().slice(0, 12),
        joinable: false,
        reason: 'Invalid room code format. Codes are 6 characters.',
      };
      res.status(quiet ? 200 : 400).json(body);
      return;
    }

    const entry = roomRegistry.get(code);
    if (!entry) {
      const body: RoomLookupResponse = {
        exists: false,
        code,
        joinable: false,
        reason: 'Room not found or expired.',
      };
      res.status(quiet ? 200 : 404).json(body);
      return;
    }

    const full = entry.playerCount >= entry.maxClients;
    const joinable = !full && (entry.phase === 'waiting' || entry.phase === 'lobby');
    const body: RoomLookupResponse = {
      exists: true,
      code: entry.code,
      roomId: entry.roomId,
      isPrivate: entry.isPrivate,
      phase: entry.phase,
      playerCount: entry.playerCount,
      maxClients: entry.maxClients,
      full,
      joinable,
      reason: full
        ? 'Room is full (2/2 players).'
        : joinable
        ? undefined
        : 'Match is already in progress.',
    };
    res.json(body);
  });

  const httpServer = http.createServer(app);
  const gameServer = new Server({
    greet: !options?.silent,
    gracefullyShutdown: false,
    transport: new WebSocketTransport({
      server: httpServer,
      pingInterval: 5000,
      pingMaxRetries: 3,
    }),
  });

  gameServer.define(ROOM_NAME, WaterfulRoom);

  await gameServer.listen(port, host);
  const addr = httpServer.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;

  if (!options?.silent) {
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        event: 'server_started',
        port: actualPort,
        host,
        cors: origins,
        publicClientUrl: process.env.PUBLIC_CLIENT_URL || 'http://localhost:5173',
      })
    );
  }

  return {
    app,
    httpServer,
    gameServer,
    port: actualPort,
    close: async () => {
      await gameServer.gracefullyShutdown(false);
    },
  };
}

// Execute immediately when run directly (not when imported by tests)
const isMain = (() => {
  const arg = process.argv[1];
  if (!arg) return false;
  return path.resolve(arg) === path.resolve(fileURLToPath(import.meta.url));
})();

if (isMain) {
  createWaterfulServer()
    .then((handle) => {
      const shutdown = async (signal: string) => {
        console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'shutdown_signal', signal }));
        setTimeout(() => process.exit(0), 5000).unref();
        await handle.close();
        process.exit(0);
      };
      process.on('SIGTERM', () => void shutdown('SIGTERM'));
      process.on('SIGINT', () => void shutdown('SIGINT'));
    })
    .catch((err) => {
      console.error('Failed to start Waterful server:', err);
      process.exit(1);
    });
}
