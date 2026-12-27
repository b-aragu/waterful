# Project Waterful — Architecture Document

## 1. Analysis of the Existing Prototype (`legacy/prototype.html`)

| Dimension | Legacy Prototype | Production Replacement |
|---|---|---|
| **Rendering** | 2D HTML `<canvas>` (`300×380`) with flat linear gradients and `ellipse()` rings | True 3D **Three.js `0.188`** PBR rendering with beveled plastic casing, custom GLSL caustics/water meniscus/jet plumes, instanced 3D bubbles, and dual-viewport scissor rendering |
| **Physics** | Fake 2D point kinematics: rings are `(x, y, a)` ellipses; peg capture checks `Math.abs(r.x - px) < R * 0.85` at a crossing line; rings cannot rotate in 3D or physically thread around pegs | **Rapier 3D (`@dimforge/rapier3d-compat@0.21`)** rigid-body physics in WASM with CCD and **12-capsule compound torus colliders** per ring colliding against real rounded vertical peg capsules |
| **Placement Logic** | Instant capture & vertical slide with `Math.random()` turbulence | Physical threading around the peg, upright orientation check, velocity settling timer (`0.45s`), and zero-teleport lock at the actual physical resting pose |
| **Multiplayer** | Shared-device local 2P on one screen (`A/D` and `J/L`) | **Online Internet Multiplayer** (1v1 on separate devices) via **Colyseus `0.18`** authoritative rooms over WebSockets |
| **State & Trust** | Single mutable global object in browser memory | Authoritative server owns match clock, dual independent `ToySimulation` instances, ring positions, placement detection, and winner determination |
| **Audio** | Basic single Web Audio oscillator tones | Layered procedural Web Audio SFX: rubber pump clicks, pressurized water jet whoosh, bubbles, velocity-scaled ring clinks, ascending chime scale, countdown & victory fanfare |
| **Structure** | Single 120-line HTML file | Typed pnpm monorepo: `packages/shared`, `packages/server`, `packages/client` |

### Preserved Gameplay Ideas
- **Two-pump hydrodynamic feel**: Rising-edge pressure burst (`1.0`) decaying to a steady held floor (`0.28`) so tapping creates sharp pops and holding sustains floatation.
- **Sloped chamber floor**: Gently funnels resting rings back toward the left/right water jet nozzles so rings never get permanently stranded in dead corners.
- **Six color-coded glossy rings** with instant visual progress pips and celebratory feedback when seated on a peg.
- **Quick-to-grasp controls**: Touch/mouse pumps plus keyboard (`A`/`D` and `ArrowLeft`/`ArrowRight`).

### Known Bugs & Limitations Fixed
- `TAU = 7` approximation in prototype drawing.
- Non-deterministic `Math.random()` turbulence in the physics step.
- Local-only 2-player screen forcing landscape mode on phones.
- No server authority, reconnection, matchmaking, room codes, or invitation URLs.
- No real ring-hole collision geometry.

---

## 2. Engine & Library Evaluation

### A. Rendering Engine
| Option | Strengths | Weaknesses | Verdict |
|---|---|---|---|
| **Three.js `0.188`** | True 3D physical toy casing, glossy PBR rings with clearcoat, real 3D tumbling, custom mobile-friendly GLSL caustics/meniscus shaders, single `WebGLRenderer` with scissor viewports for 1v1 | Slightly higher setup complexity than 2D canvas | **Selected** — best captures the vintage physical handheld Waterful toy |
| Phaser 4 | Strong 2D sprite & scene framework | 2.5D approximations still fake ring thickness and 3D tumbling | Rejected |
| PixiJS | Fast 2D WebGL batching | Same 2.5D limitation; requires building custom 3D math | Rejected |

### B. Physics Engine
| Option | Strengths | Weaknesses | Verdict |
|---|---|---|---|
| **Rapier 3D (`@dimforge/rapier3d-compat@0.21`)** | WASM speed, identical package runs in Node.js server & browser, native compound colliders on dynamic bodies, CCD, clean memory disposal | Must call `await RAPIER.init()` and `world.free()` explicitly | **Selected** |
| Matter.js | Easy 2D JS setup | 2D only — cannot represent a physical torus hole enclosing a vertical peg | Rejected |
| Box2D | Robust 2D rigid bodies | 2D only | Rejected |

### C. Multiplayer Networking
| Option | Strengths | Weaknesses | Verdict |
|---|---|---|---|
| **Colyseus `0.18` + `@colyseus/sdk` `0.18`** | Purpose-built authoritative rooms, `@colyseus/schema` v5 binary delta sync, built-in matchmaking, private room IDs, `allowReconnection` + `onDrop`, automatic client reconnection | Requires persistent Node.js host (cannot run on static-only hosting) | **Selected** |
| Raw WebSockets | Zero framework overhead | Requires re-implementing room lifecycle, delta encoding, seat reservation, reconnection tokens, and matchmaking from scratch | Rejected |

---

## 3. Ring-Around-Peg Compound Torus Collider Math

A circular/sphere collider cannot pass around a vertical peg. Each ring is constructed as a single dynamic Rapier `RigidBody` with **CCD enabled** and **12 tangent capsule colliders** arranged in the ring's local XZ plane:

- **Major radius (`R_MAJOR`)**: `0.44`
- **Tube radius (`R_TUBE`)**: `0.115`
- **Segment centerline radius (`R_MID`)**: `0.425`
- **Inner clear hole radius (`R_INNER`)**: `0.425 - 0.115 = 0.310`
- **Peg capsule radius (`PEG_RADIUS`)**: `0.135`
- **Clearance ratio**: `0.310 / 0.135 = 2.30×` (forgiving enough to be fun, tight enough to require real alignment and low tilt!)

For segment `i ∈ [0..11]` with angle `θ = (i + 0.5) · (2π / 12)`:
- Local offset: `(R_MID · cos θ, 0, R_MID · sin θ)`
- Capsule half-height: `0.114` (spans smoothly between neighbors to close gaps)
- Local quaternion rotating Rapier's default Y-axis capsule to tangent `(-sin θ, 0, cos θ)`:
  `(x, y, z, w) = (cos θ · √½, 0, sin θ · √½, √½)`

### Authoritative Physical Placement Detection
A ring is never teleported or scored simply for passing near a peg. Every server tick:
1. Radial containment: `hypot(x - pegX, z) < R_INNER × 0.98`
2. Vertical containment: `PEG_BASE_Y - 0.05 ≤ y < PEG_TIP_Y - 0.18`
3. Orientation: ring local `+Y` axis satisfies `|ny| > 0.62` (reasonably flat around the peg)
4. Resting velocity: `linearSpeed < 0.70`, `angularSpeed < 2.4`, and resting near pedestal/stack height
5. Stability duration: conditions hold for `0.45s` continuously (`SETTLE_REQUIRED_SEC`) before the ring transitions to fixed at its exact physical resting pose and increments `placedCount`.

---

## 4. Authoritative Multiplayer Architecture

```
Browser A (@colyseus/sdk)                 Browser B (@colyseus/sdk)
  ├─ 3D StageRenderer (dual scissor)        ├─ 3D StageRenderer (dual scissor)
  ├─ Immediate local pump feedback          ├─ Immediate local pump feedback
  ├─ SnapshotBuffer (~45ms lerp/slerp)      ├─ SnapshotBuffer (~45ms lerp/slerp)
  └─ WebSocket ───────────────┐   ┌─────────── WebSocket
                              ▼   ▼
                 Colyseus 0.18 WaterfulRoom (Node.js)
                 ├─ Shared authoritative match clock (60 Hz)
                 ├─ Strict input validation & rate limiting
                 ├─ Private room codes + Quick Match
                 ├─ 25s reconnection grace period (onDrop)
                 ├─ ToySimulation A (Rapier 3D, seed S)
                 └─ ToySimulation B (Rapier 3D, seed S)
```

- **Zero cross-talk**: Client A's messages only ever address `simulations.get(clientA.sessionId)`.
- **Zero client trust**: Unrecognized or spoofed messages (`set_score`, `claim_win`, `place_ring`) are ignored.
- **Deterministic fairness**: Both players start with identical ring poses and the same Mulberry32 PRNG seed for water turbulence.
- **Tie-breaking**: If both reach `targetRings` in the exact same server physics tick, compare sub-tick `finishTimeMs`; equal timestamps yield `"draw"`.

---

## 5. Mobile-Friendly 3D Visual & Shader Strategy

- **Single `WebGLRenderer`** with `ACESFilmicToneMapping`, pixel ratio capped at `Math.min(devicePixelRatio, 2)`.
- **Avoid heavy full-screen transmission passes** on mobile; instead combine:
  - Translucent `MeshPhysicalMaterial` shell with `clearcoat`, procedural micro-scratch roughness map, and beveled `ExtrudeGeometry`.
  - Lightweight custom GLSL `ShaderMaterial` caustics backdrop (dual scrolling trigonometric waves + depth shafts, `precision mediump float`).
  - Dynamic water meniscus surface wave driven by live jet intensity.
  - `InstancedMesh` 3D bubble pool (120 shimmering spheres per toy).
  - Real Fresnel sheen on the front acrylic pane.
- **Responsive Viewport Layout**:
  - Desktop/Landscape (`aspect ≥ 1.15`): side-by-side scissor viewports (`56%` Player / `44%` Opponent).
  - Mobile Portrait (`aspect < 1.15`): primary Player toy filling the center/lower area + sleek live 3D Picture-in-Picture Opponent viewport in the upper-right corner.

---

## 6. Deployment Topology

- **Frontend (`packages/client`)**: Static Vite build deployed to **Netlify** or **Vercel** with SPA fallback (`/* → /index.html 200`) supporting deep links `/play/:code`.
- **Authoritative Server (`packages/server`)**: Persistent Node.js WebSocket container deployed to **Fly.io**, **Render**, or **Colyseus Cloud** using `packages/server/Dockerfile`, exposing `GET /health` and `GET /api/rooms/:code`.
