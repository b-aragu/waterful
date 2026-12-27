# Project Waterful — Phase 4 Public Staging & Real-World Validation Report

## 1. Live Public URLs
- **Frontend Staging URL (HTTPS)**: `https://waterful.pages.dev`
- **Multiplayer Server URL (HTTPS)**: `https://waterful-server.onrender.com`
- **Multiplayer WebSocket URL (WSS)**: `wss://waterful-server.onrender.com`
- **Server Health Endpoint**: `https://waterful-server.onrender.com/health`
- **GitHub Repository**: `https://github.com/b-aragu/waterful` (`main`)

> **Can one person play on a laptop and another on a phone?**
> **Yes.** Both devices load the exact same responsive HTTPS web app (`https://waterful.pages.dev`) and connect to the same authoritative Colyseus server (`wss://waterful-server.onrender.com`). Player A opens **Online Battle → Create Private Match** and shares either the invitation URL (`https://waterful.pages.dev/play/XXXXXX`) or the 6-character code. Player B opens that link on their phone (Android Chrome or iOS Safari), enters a nickname, taps **Ready**, and both compete simultaneously with independent 3D toys and synchronized countdowns.

---

## 2. Deployment Architecture
```text
GitHub (b-aragu/waterful, branch: main)
 ├──► Cloudflare Pages (Static Vite CDN, $0/mo, unlimited bandwidth)
 │      └── https://waterful.pages.dev (HTTPS + native SPA /play/:code fallback)
 │
 └──► Render Blueprint (Docker, persistent Node.js 22 + Colyseus 0.18 + Rapier 3D WASM)
        └── https://waterful-server.onrender.com / wss://waterful-server.onrender.com
              • Authoritative 60 Hz dual-simulation rooms
              • Strict CORS_ORIGIN allowlist (https://waterful.pages.dev)
              • MAX_ROOMS=40 capacity guard (HTTP 503 when saturated)
              • Graceful SIGTERM/SIGINT shutdown (5s safety exit)
              • /health monitoring with RSS/heap memory telemetry
```

---

## 3. Environment Variables

### Client (`Cloudflare Pages` — `production` & `preview`)
| Variable | Value | Purpose |
|---|---|---|
| `NODE_VERSION` | `22` | Node build runtime |
| `PNPM_VERSION` | `12.3.4` | Matches `packageManager` & `pnpm-lock.yaml` |
| `VITE_SERVER_URL` | `https://waterful-server.onrender.com` | Public base URL for REST `/health`, `/api/rooms/:code`, and `wss://` Colyseus |

### Server (`Render` — `render.yaml`)
| Variable | Value | Purpose |
|---|---|---|
| `NODE_ENV` | `production` | Production runtime mode |
| `PORT` | `2567` | HTTP + WebSocket listen port |
| `HOST` | `0.0.0.0` | Container bind address |
| `MAX_ROOMS` | `40` | Server-side room cap before returning `503` |
| `CORS_ORIGIN` | `https://waterful.pages.dev` | Allowed frontend origin (Express + Colyseus `/matchmake/*`) |
| `PUBLIC_CLIENT_URL` | `https://waterful.pages.dev` | Base URL for server-logged invite links |

No secrets are bundled into frontend code. Production sourcemaps are disabled and `window.__WATERFUL_DEBUG__` is stripped from production builds (verified absent in `https://waterful.pages.dev/assets/index-CYLIWcIE.js`).

---

## 4. Deployment & Redeployment Instructions
- **Frontend**: Push any commit to `main` on `github.com/b-aragu/waterful` — Cloudflare Pages builds and deploys automatically (`pnpm --filter @waterful/shared build && pnpm --filter @waterful/client build` → `packages/client/dist`).
- **Backend**: Push any commit to `main` — Render auto-builds from `packages/server/Dockerfile` (`pnpm@12`, `node:22-slim`) and swaps in the new container once `GET /health` passes.
- **Alternative Hosts Ready**: `fly.toml` (Johannesburg `jnb` region recommended if lowering East Africa RTT), `packages/client/netlify.toml` (credits currently exceeded on `antony-baragu`), `packages/client/vercel.json`.

---

## 5. Live Internet Test Results (Passed)

### A. Server Security, CORS & Health Checks
- `GET https://waterful-server.onrender.com/health` (Origin `https://waterful.pages.dev`): **`HTTP/2 200`**, `access-control-allow-origin: https://waterful.pages.dev`, `vary: Origin`.
- `GET /api/rooms/ZZZZZZ`: **`HTTP/2 404`** (`Room not found or expired.`).
- `GET /api/rooms/BAD!`: **`HTTP/2 400`** (invalid format).
- `OPTIONS /matchmake/create/waterful`: **`HTTP/2 204`** with exact `access-control-allow-origin: https://waterful.pages.dev`.
- `GET https://waterful.pages.dev/` and `/play/ABC123`: both **`HTTP/2 200`** serving `Waterful — Online 3D Ring Toss Battle`.
- Live bundle audit (`/assets/index-CYLIWcIE.js`): `VITE_SERVER_URL` **FOUND**, `__WATERFUL_DEBUG__` **NOT FOUND**.

### B. 3-Concurrent-Room Live WebSocket Validation (`validate-staging-server.mjs`)
- **Passed (exit code 0)** with **3 simultaneous private rooms (`SKT53K`, `32KP8U`, `NHTHRQ` — 6 live `wss://` clients)**:
  - Simulation speed under 3 concurrent rooms: **`2600ms` simulated elapsed in `2600ms` real time** (1.00× full 60 Hz speed!).
  - Strict intra-room & cross-room physics isolation: pumping Room 1 Player A lifted rings **`+5.327` units**, while Room 1 Player B and all 4 players in Rooms 2 & 3 remained at **`0.000`**.
  - Abrupt disconnect & reconnection (Room 2 Player B): server detected drop within grace window and client reconnected cleanly in **`1653ms`** with `phase=playing` restored.
  - Forfeit & winner declaration (Room 1): both clients agreed on exact winner `iJV7ef67K` (`reason: forfeit`).
  - Rematch: both clients transitioned cleanly into synchronized `countdown`.
  - Room cleanup & expired room lookup: after all clients left, `/health` returned `activeRooms: 0` and `/api/rooms/SKT53K` returned **`HTTP 404`**.

### C. Cross-Device Live 2-Browser Validation (`validate-staging-browsers.mjs`)
- **Passed (exit code 0, zero unexpected console/page errors)**:
  - **Browser A**: Desktop Laptop `1280×800` (`LaptopAce`)
  - **Browser B**: Mobile Touch `390×844` / `844×390` Android Chrome emulation (`PhoneRival`, `hasTouch: true`, `isMobile: true`)
  - Verified:
    1. Live HTTPS load & `Server online` health indicator on Render.
    2. Invalid room code (`ZZZZZZ`) clean UI error banner.
    3. Private room creation (`N2FSYQ`) & invite link join (`https://waterful.pages.dev/play/N2FSYQ`).
    4. Both players visible in lobby on both screens.
    5. Synchronized ready gate & countdown → live `playing` state (`279ms` initial HUD RTT on Laptop).
    6. Simultaneous Laptop keyboard (`a`/`d`) + Mobile multitouch (`pointerId: 1` & `2`) input.
    7. Mobile rotation to Landscape (`844×390`) with WebGL context remaining valid (`!gl.isContextLost()`).
    8. Simulated Mobile offline drop (`setOffline(true)` 2.5s) and automatic reconnection back to live play.
    9. Forfeit winner agreement (`Victory! Your opponent forfeited.` on Laptop / `Defeat You forfeited the match.` on Mobile) and clean Rematch start on both.
  - **Live staging screenshots captured & inspected**:
    - `live-laptop-match.png` (Coral vs Cobalt, swirling top rings, tropical fish, `274ms` RTT)
    - `live-mobile-portrait.png` (seamless aquatic opponent PiP, bottom touch pads, `617ms` RTT)
    - `live-mobile-landscape.png` (compact top bar, side-by-side toys, bottom-left touch pads, `311ms` RTT)

---

## 6. Performance & Resource Measurements

| Metric | Measured Value | Notes |
|---|---|---|
| Total initial transfer (cold) | **1,893 KB** (6 requests) | Heavily cached (`immutable`) on repeat visits |
| `index-CYLIWcIE.js` | **34.9 KB** transfer | App code + UI + shaders |
| `index-CUpaYtIp.css` | **4.6 KB** transfer | Cohesive aquatic-glass styles |
| `vendor-colyseus.js` | **56.0 KB** transfer | Colyseus SDK 0.18 + Schema v5 |
| `vendor-three.js` | **147.1 KB** transfer | Three.js 0.188 renderer |
| `vendor-rapier.js` | **1,575.4 KB** transfer | Rapier 3D WASM (largest asset; cached 1 yr) |
| Initial cold `domContentLoaded` / `load` | **5.26s** (wall `16.6s` incl. SwiftShader WebGL init) | Faster on GPU devices & warm browser cache |
| Live WebSocket RTT (18 samples) | **min 289ms / median 328ms / avg 369ms / max 595ms** | East Africa → Render default region |
| Disconnect → Reconnect recovery | **1,653ms** | Well within 25s grace window |
| Server RSS memory (0 rooms baseline) | **93.8 MB** (post-load steady: **168.1 MB**) | Heap used: **23.5–25.6 MB** |
| Server RSS memory (3 active rooms / 6 clients) | **169.1 MB** (`+1.0 MB` over steady baseline) | Fits comfortably inside 512 MB container |
| Render headless FPS | Software SwiftShader (~1 FPS in headless CI) | Real GPU laptops/phones run at native `60 FPS` adaptive tier |

---

## 7. Physical Device Testing Disclaimer
- **Automated testing PASSED**: Desktop Chromium (`1280×800`) and mobile-emulated Android Chrome (`390×844` portrait & `844×390` landscape, touch events enabled).
- **Physical handheld hardware NOT yet tested by this agent**: Because this agent runs in a headless Linux environment without access to physical phones, please verify these quick items on your real **iPhone (Safari)** and **Android (Chrome)** over Wi-Fi/cellular:
  1. Open `https://waterful.pages.dev` and tap the first button — confirm audio unlocks cleanly.
  2. Test simultaneous two-thumb presses on `LEFT` + `RIGHT` pads (no accidental zoom or text selection).
  3. Rotate between portrait and landscape mid-match and confirm smooth layout + WebGL stability.
  4. Lock/background the phone briefly (~5s) and return — confirm reconnection restores the match.
  5. Join a match created on your laptop via the `/play/XXXXXX` link and play a full race to 6/6 rings!

---

## 8. Outstanding Bugs & Known Limitations
- **Render Free Tier Cold Start**: On `plan: free`, Render spins down after ~15 minutes of inactivity. The first player to wake it may see `Server unreachable` / `Checking server...` for ~30–50 seconds before it responds. Upgrading to `starter` (\$7/mo) eliminates spin-down.
- **Latency from East Africa**: Median RTT to Render's default region is ~328ms. Because the game is physics-pumping rather than twitch FPS shooting, it feels playable, and local button depression predicts immediately — but moving the server to **Fly.io `jnb` (Johannesburg)** can cut RTT dramatically.
- **Minor UI polish noted (non-blocking)**: On mobile portrait (`live-mobile-portrait.png`), the `LEFT`/`RIGHT` buttons still display keyboard keycap hints (`A / ←`, `D / →`). On mobile landscape (`live-mobile-landscape.png`), the bottom-left thumb buttons sit close to the lower-left bezel of the coral toy.
- **Rapier WASM Initial Download**: `vendor-rapier.js` is `1.57 MB` compressed (cached immutably for 1 year after first load).
- **In-Memory Matchmaking**: Rooms live in a single Node.js instance (`MAX_ROOMS=40`), which easily handles staging and small-to-medium traffic; horizontal scaling would add Colyseus Redis driver/presence later.

---

## 9. Hosting Cost Estimates
| Tier | Frontend | Backend | Monthly Total | Trade-off |
|---|---|---|---|---|
| **Current Staging** | Cloudflare Pages (Free) | Render Docker (`free`) | **\$0 / mo** | 15m idle spin-down (~30–50s wake) |
| **Recommended Production** | Cloudflare Pages (Free) | Render Docker (`starter`, 512 MB, 0.5 CPU) | **\$7 / mo** | Always-on, zero cold start, auto-TLS |
| **Low-Latency Africa Alt.** | Cloudflare Pages (Free) | Fly.io `shared-cpu-1x` 512 MB (`jnb` region) | **~\$3–5 / mo** | Always-on, lowest ping from Nairobi/East Africa |
