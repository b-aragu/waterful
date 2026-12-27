# Project Waterful — Milestone Checklist

- [x] **Milestone 1**: Research and architecture (`docs/ARCHITECTURE.md`, archived `legacy/prototype.html`)
- [x] **Milestone 2**: Select rendering engine (Three.js `0.188`) and physics engine (Rapier 3D `0.21`) + Colyseus `0.18`
- [x] **Milestone 3**: Rebuild the 3D physical toy, custom GLSL caustics/water/plume shaders, studio PBR lighting, and Phase 3 miniature aquatic world (`AquaticWorld3D.ts`)
- [x] **Milestone 4**: Build, balance-tune, and validate the shared Rapier 3D physics core (12-capsule compound torus rings + pegs + 6/6 unit tests passing)
- [x] **Milestone 5**: Implement complete Solo gameplay mode (wall-clock countdown, pause/resume, restart, Chill/Classic/Pro difficulty, shell colors, best times)
- [x] **Milestone 6**: Create the authoritative Colyseus `0.18` multiplayer server with dual independent 60 Hz Rapier simulations, strict validation, and rate limiting
- [x] **Milestone 7**: Implement private rooms, 6-character room codes, `/api/rooms/:code` validation, and shareable `/play/:code` invitation links
- [x] **Milestone 8**: Implement Quick Match matchmaking (no fake bots) and polished pre-match lobby with Ready gate
- [x] **Milestone 9**: Connect both clients to live synchronized multiplayer matches with SnapshotBuffer interpolation, local pump prediction, and contrasting 1v1 shells
- [x] **Milestone 10**: Implement 25s reconnection grace period (`onDrop` + `allowReconnection`), disconnect banner, forfeit, and synchronized rematch lifecycle
- [x] **Milestone 11**: Complete procedural Web Audio sound design (SFX + underwater ambience + persistent Audio Settings popover), haptics, victory confetti, inline SVG icons, and non-blocking Victory card
- [x] **Milestone 12**: Conduct automated unit (6/6), server integration (5/5), and real 2-browser Playwright E2E testing + 11-screenshot Phase 3 visual QA inspection
- [x] **Milestone 13**: Prepare independent production deployment configs (Dockerfile, Fly.io, Render, Netlify, Vercel) and `docs/DEPLOYMENT.md`
- [x] **Milestone 14 (Staging Live & Internet-Verified)**: Public staging deployed to **Cloudflare Pages** (`https://waterful.pages.dev`, GitHub auto-deploy) + **Render Docker** (`https://waterful-server.onrender.com`, `wss://`). Passed 3-concurrent-room isolation, `1653ms` reconnect, and cross-device Laptop + Mobile Playwright E2E (`docs/PHASE4_STAGING_REPORT.md`). *(Physical handheld iOS Safari / Android Chrome smoke test ready for user.)*
