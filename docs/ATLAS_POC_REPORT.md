# Project Waterful — Experimental World Labs Atlas Integration Report

## Executive Summary & Recommendation
**Recommendation: KEEP procedural Three.js (`AquaticWorld3D.ts`) in production (`main`). Do NOT ship the Atlas `.spz` or `.glb` background in production by default.**

While World Labs Atlas generated a genuinely **photorealistic sunlit coral cove** from a single text prompt and reconstructed it into both a **2M-splat `.spz`** and a **641k-face textured `.glb`**, real-world browser benchmarking proves that for a **competitive mobile-first browser arcade game**, the tradeoffs heavily outweigh the visual gains over our custom Phase 5 procedural underwater world:
- **Asset Size**: `33.34 MB` (`.spz`) / `18.21 MB` raw (`11.12 MB` gzip, `.glb`) vs **`~0 KB` external asset** (`AquaticWorld3D`).
- **Bundle Overhead**: `@sparkjsdev/spark` + `GLTFLoader` added **`+983 KB` gzipped** to the JS bundle (`index.js` jumped from `36.2 KB` → `1,019.9 KB` gz).
- **Runtime Performance**: `2,000,000` Gaussian splats (`atlas-splat`) timed out rendering/screenshot capture (`>90s`) under software WebGL, and static `mesh.glb` took **`17.1s` desktop / `7.0s` mobile** locally to load and parse.
- **Open-Water Artifacts**: Both converted views showed open-boundary artifacts typical of underwater scenes (a dark-blue unseen horizon cutout hole behind the toy in `cmp-atlas-mesh.png`, and faceted foreground kelp triangles).
- **Art-Direction Cohesion**: Static baked photographic lighting lacks live animated caustics, reactive jet lighting, and swimming fish — whereas Phase 5's procedural `AquaticWorld3D` harmonizes naturally with the playful glossy TOMY plastic toy aesthetic and stays silky-smooth on phones.

The working experimental integration is preserved cleanly on isolated branch **`feat/atlas-underwater-poc`** (`7ca0cac`) with `?env=atlas-splat`, `?env=atlas-mesh`, and `?env=procedural` toggles.

---

## 1. API & Technology Research Summary
- **Official API**: `https://api.atlas.worldlabs.ai/api/v2` (`worldlabs` CLI `0.6.0`), authenticated via `WLT_API_KEY` stored strictly in gitignored local `.env` (`chmod 600` — zero keys in frontend code or git history).
- **Core Pipeline Tasks Verified**:
  1. `atlasTextToImage` — Generates clean 8-bit RGB concept imagery (`2720×1536` at `16:9`).
  2. `images2PosedRGBD` — Estimates metric-scale RUB camera pose + linear EXR depth + confidence map.
  3. `atlasGenerate` (`returnDepth: true`) — Expands posed frame into consistent multi-view parallax frames with depth.
  4. `posedImages2Splats` — Reconstructs refined Gaussian splats (`.spz`, `2,000,000` splats; `5,000` credits / `\$5.00` refined, `500` credits / `\$0.50` draft).
  5. `splats2Mesh` — Converts `.spz` into a textured `.glb` polygon mesh (`image_texture`, up to `4K–8K`; we used `2048px`).
- **Spark.js Integration**: `@sparkjsdev/spark` installed cleanly alongside `three@0.188.0` via `SparkRenderer` + `SplatMesh`, reading SPZ natively in Three.js.

---

## 2. Experimental Pipeline Executed (1 Single Cove Experiment)
No HUD or Waterful toy screenshots were fed to Atlas; we generated a clean empty underwater cove first:

| Stage | Task | Operation ID | Result / Asset ID |
|---|---|---|---|
| 1. Concept | `atlasTextToImage` (`16:9`, `seed: 42`) | `a00f9f32441e4a369889a01662981629` | `asset_52727495223af71832d92d0af30f1d8c` (`5.2 MB` PNG, clean sunlit coral cove) |
| 2. Pose & Depth | `images2PosedRGBD` (`1280×720`) | `c259c6f211774eb68ca8402fdbb53f6e` | `frames_0_image.jpg` + `depth.exr` (`RUB` pose `[0, 30.12, 0]`) |
| 3. Parallax Views | `atlasGenerate` (`6` cameras, `returnDepth: true`) | `d5cb4437f2444a7fb6f93a679e501358` | Visually filtered: kept **5 coherent frames** (`source` + views `0,1,2,3`), dropped rolled edge views `4,5` |
| 4. Splats | `posedImages2Splats` (`refined`, 5 frames) | `16a1f18f49c54681976f7963123853e2` | `refinedSplats_2000000.spz` (**`33.34 MB`**), `asset_fa2c05c7665c6f8b3f924382db08ec43` |
| 5. Mesh Export | `splats2Mesh` (`image_texture`, `2048px`) | `07ca71b59ed44a319c6f2932ae1f5f5f` | `mesh.glb` (**`18.21 MB`**, `641,642` faces, `343,073` verts, `41.46s`), `asset_0ae07e8627297b347ebbd5feb85da19f` |

---

## 3. Quantitative & Qualitative Comparison

| Criterion | Procedural `AquaticWorld3D` (`main`) | Atlas `.glb` Mesh (`feat/atlas-underwater-poc`) | Atlas `.spz` Splats via Spark.js (`feat/atlas-underwater-poc`) |
|---|---|---|---|
| **External Env Asset Size (raw)** | **`0 KB`** (procedural shaders) | `18.21 MB` (`641,642` faces) | `33.34 MB` (`2,000,000` splats) |
| **Gzipped Transfer Size** | **`0 KB`** | `11.12 MB` | `33.34 MB` (already ZSTD) |
| **Client JS Overhead (gz)** | **`36.2 KB`** (`index.js`) | `+983 KB` gz (in PoC bundle w/ Spark) | `+983 KB` gz (`@sparkjsdev/spark`) |
| **Observed Load Time (local)** | **Instant (`<50ms`)** | `17,103 ms` desktop / `6,973 ms` mobile | `35,967 ms` desktop (`initialized`) |
| **Software WebGL Screenshot** | Clean & fast | Clean (`cmp-atlas-mesh.png`) | **Timed out (`>90s`)** sorting 2M splats |
| **Visual Fidelity** | Crisp stylized arcade cove, live caustics, sunbeams, swaying grass & swimming fish | **Photorealistic sand/coral lighting**, but static | Highest raw neural fidelity (when GPU allows) |
| **Artifacts Observed** | None | Horizon cutout hole behind toy; faceted foreground kelp | Unseen open-water edge floaters in wide views (`4,5`) |
| **Reactive / Live Motion** | Yes (caustics, rays, fish, bubbles, jet energy) | Static baked geometry/texture | Static baked splats |
| **Mobile Viability (cellular)** | **Excellent** (3 adaptive tiers, tiny download) | Poor (`11–20 MB` extra + 641k tris) | Very Poor (`33 MB` + high GPU sort cost) |
| **Cost per Environment** | **\$0** | **~\$8–\$8.50** (splats + mesh) | **~\$5.00** (refined) / **~\$0.50** (draft) |

---

## 4. Comparison Screenshots
Stored in `scratch/phase5/atlas-comparison/`:
- `cmp-procedural.png` — Current Phase 5 procedural `AquaticWorld3D` behind the Coral toy.
- `cmp-atlas-mesh.png` — Converted Atlas `mesh.glb` (`18.21 MB`, `641k` faces) behind the exact same live Waterful toy (showing photorealistic sand/reef **plus** the dark unseen horizon cutout behind the toy and faceted lower-left kelp).
- *(Note: `cmp-atlas-splat.png` timed out after `90s` under CPU SwiftShader WebGL sorting 2M splats, confirming heavy GPU requirements.)*

---

## 5. Future Option (If Revisiting Atlas Later)
If you ever want an **optional desktop-only "Photo Reef" theme**, the cleanest path would be:
1. Run `splats2Mesh` with a **face-count decimation cap** (`~25k–50k` tris) + Draco/KTX2 compression (targeting `<2 MB` `.glb`).
2. Lazy-load the `.glb` **only** when a desktop GPU user explicitly clicks a theme toggle (never on initial load, never on mobile).
3. Layer procedural animated caustics, fish, and bubbles in front of it so the scene still feels alive.

For **production Waterful today**, the Phase 5 custom Three.js `AquaticWorld3D` is unequivocally faster, cheaper, cleaner, better-harmonized with the toys, and far more reliable on real mobile phones.
