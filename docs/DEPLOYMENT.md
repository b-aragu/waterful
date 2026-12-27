# Project Waterful — Deployment Guide

Project Waterful requires **two independently deployable services**:

1. **Client (`packages/client`)** — Static Vite bundle (HTML/JS/CSS/WebGL). Hosts nicely on Netlify, Vercel, or Cloudflare Pages.
2. **Authoritative Server (`packages/server`)** — Persistent Node.js WebSocket server running **Colyseus `0.18`** + **Rapier 3D WASM**. Must run on infrastructure supporting long-lived WebSocket connections and in-memory room state (Fly.io, Render, Railway, VPS, or Colyseus Cloud).

> Static-only hosts (Netlify/Vercel alone) **cannot** host the authoritative multiplayer Colyseus server.

---

## 1. Environment Variables

### Server (`packages/server`)
| Variable | Default | Description |
|---|---|---|
| `PORT` | `2567` | HTTP + WebSocket listen port |
| `HOST` | `0.0.0.0` | Bind address |
| `NODE_ENV` | `development` | `production` disables verbose dev helpers |
| `CORS_ORIGIN` | `http://localhost:5173` | Comma-separated allowed frontend origins |
| `PUBLIC_CLIENT_URL` | `http://localhost:5173` | Base URL for logging shareable invite URLs |
| `WATERFUL_TARGET_RINGS` | `6` | Optional server-only override for match ring target (never client-controlled) |

### Client (`packages/client`)
| Variable | Default | Description |
|---|---|---|
| `VITE_SERVER_URL` | `http://<hostname>:2567` | Public HTTP(S) base URL of your deployed Colyseus server (e.g. `https://waterful-game-server.fly.dev`) |

---

## 2. Deploy the Authoritative Server

### Option A: Fly.io (`fly.toml`)
```bash
fly launch --no-deploy
fly secrets set CORS_ORIGIN="https://your-waterful-app.netlify.app" PUBLIC_CLIENT_URL="https://your-waterful-app.netlify.app"
fly deploy
```
`min_machines_running = 1` keeps WebSocket room state alive without cold-starting mid-match.

### Option B: Render (`render.yaml`)
1. Connect this repository in Render as a **Blueprint**.
2. Set `CORS_ORIGIN` and `PUBLIC_CLIENT_URL` to your deployed client origin.
3. Render monitors `GET /health` automatically.

### Option C: Self-hosted Docker
```bash
docker build -f packages/server/Dockerfile -t waterful-server .
docker run -d -p 2567:2567 \
  -e NODE_ENV=production \
  -e CORS_ORIGIN="https://your-waterful-app.netlify.app" \
  waterful-server
```

---

## 3. Deploy the Frontend Client

### Cloudflare Pages *(Active Staging — GitHub-Connected)*
- **Live URL**: `https://waterful.pages.dev`
- **Repository**: `b-aragu/waterful` (`main` branch auto-deploys)
- **Build command**: `pnpm --filter @waterful/shared build && pnpm --filter @waterful/client build`
- **Build output directory**: `packages/client/dist`
- **Env vars**:
  - `NODE_VERSION=22`
  - `PNPM_VERSION=12.3.4`
  - `VITE_SERVER_URL=https://waterful-server.onrender.com`
- Cache headers live in `packages/client/public/_headers`. SPA routing for `/play/:code` works natively on Cloudflare Pages (no `_redirects` file needed).

### Netlify (`packages/client/netlify.toml`)
- Base directory: `packages/client`
- Build command: `pnpm --filter @waterful/shared build && pnpm --filter @waterful/client build`
- Publish directory: `packages/client/dist`
- Env var: `VITE_SERVER_URL=https://your-server-domain`
- SPA rewrite (`/* -> /index.html 200`) ensures `/play/ABC123` invitation links resolve cleanly.

### Vercel (`packages/client/vercel.json`)
- Root directory: `packages/client`
- Env var: `VITE_SERVER_URL=https://your-server-domain`

---

## 4. Health Checks & Monitoring

- **`GET /health`**: Returns `{ status: "ok", version, uptimeSec, activeRooms, timestamp }`.
- **`GET /api/rooms/:code`**: Returns room availability (`exists`, `phase`, `playerCount`, `maxClients`, `full`, `joinable`, `reason`).
- **Logs**: Structured JSON-friendly console logs emitted on room creation, player join/drop/reconnect, match start, match finish, and room disposal.
- **Shutdown**: Handles `SIGTERM` and `SIGINT` gracefully, freeing Rapier WASM worlds on disposal.
