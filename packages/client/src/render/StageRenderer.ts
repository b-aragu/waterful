import * as THREE from 'three';
import type { RingTransform } from '@waterful/shared';
import { AquaticWorld3D, type QualityTier } from './AquaticWorld3D.js';
import { AtlasBackdrop3D, type AtlasBackdropMode, type AtlasTelemetry } from './AtlasBackdrop3D.js';
import { ToyScene3D } from './ToyScene3D.js';

export type StageMode = 'hero' | 'solo' | 'online';

/**
 * Builds a custom studio-aquatic PBR environment map (no external HDR download):
 * soft warm daylight key softbox, gentle cool side bounce panels, and deep
 * turquoise underwater ambient surround so molded plastic casings show rich
 * realistic reflections without blowing out the top edge to pure white.
 */
function createStudioAquaticEnvironment(): THREE.Scene {
  const s = new THREE.Scene();
  s.background = new THREE.Color('#13465e');

  const addPanel = (
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    rx: number,
    ry: number,
    color: string,
    intensity = 1
  ) => {
    const col = new THREE.Color(color).multiplyScalar(intensity);
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide })
    );
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    s.add(m);
  };

  // Overhead softbox (warm-neutral daylight, controlled intensity)
  addPanel(14, 9, 0, 10, 4, Math.PI / 2, 0, '#e8f9ff', 1.65);
  // Front-right studio key strip reflector
  addPanel(6, 14, 10, 3, 9, 0, -Math.PI / 3.2, '#fff4e0', 1.85);
  // Front-left aqua rim reflector
  addPanel(5, 13, -11, 2, 6, 0, Math.PI / 2.6, '#7ceaff', 1.55);
  // Soft deep ocean floor bounce
  addPanel(18, 18, 0, -9, 0, -Math.PI / 2, 0, '#0a3147', 0.9);
  // Rear turquoise halo for translucent bezel edge glow
  addPanel(18, 10, 0, 4, -12, 0, 0, '#36b5cf', 1.15);

  return s;
}

/**
 * Single WebGLRenderer combining:
 * 1. Full-screen client-side miniature AquaticWorld3D (sunbeams, sculpted seabed,
 *    coral wings, swaying flora, ambient fish schools, depth motes & bubbles)
 * 2. One (hero / solo) or two (online 1v1) foreground 3D Waterful toy viewports
 *    via setViewport / setScissor with adaptive GPU quality and context-loss recovery.
 */
export class StageRenderer {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private pmrem: THREE.PMREMGenerator;
  private envTex: THREE.Texture;

  readonly world: AquaticWorld3D;
  private atlasWorld: AtlasBackdrop3D | null = null;
  readonly localToy: ToyScene3D;
  readonly opponentToy: ToyScene3D;
  private mode: StageMode = 'hero';
  private tier: QualityTier;

  private fpsSamples: number[] = [];
  private currentFps = 60;
  private width = 1280;
  private height = 720;
  private softwareRenderer = false;
  private contextLost = false;
  private jetEnergy = 0;

  constructor(
    canvas: HTMLCanvasElement,
    localShell = 'coral',
    onContextLostChange?: (lost: boolean) => void
  ) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });

    try {
      const gl = this.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const name = dbg
        ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
        : String(gl.getParameter(gl.RENDERER) || '');
      this.softwareRenderer = /swiftshader|llvmpipe|software/i.test(name);
    } catch {
      this.softwareRenderer = false;
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    const lowMem =
      typeof navigator !== 'undefined' &&
      typeof (navigator as unknown as { deviceMemory?: number }).deviceMemory === 'number' &&
      (navigator as unknown as { deviceMemory: number }).deviceMemory <= 4;

    this.tier = this.softwareRenderer ? 'low' : lowMem ? 'medium' : 'high';

    this.renderer.setPixelRatio(
      this.tier === 'low' ? 1 : Math.min(window.devicePixelRatio || 1, this.tier === 'medium' ? 1.5 : 2)
    );
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = this.tier === 'high';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.autoClear = false;
    this.renderer.setScissorTest(true);

    // Custom studio-aquatic PBR reflections (zero external downloads)
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTex = this.pmrem.fromScene(createStudioAquaticEnvironment(), 0.05).texture;

    this.world = new AquaticWorld3D(this.tier, reducedMotion);
    // Experimental Atlas environment selector (?env=atlas-splat | ?env=atlas-mesh)
    try {
      const envParam = new URLSearchParams(window.location.search).get('env');
      if (envParam === 'atlas-splat' || envParam === 'atlas-mesh') {
        this.atlasWorld = new AtlasBackdrop3D(envParam as AtlasBackdropMode, this.renderer);
        (window as unknown as { __ATLAS_TELEMETRY__?: () => AtlasTelemetry }).__ATLAS_TELEMETRY__ = () =>
          this.atlasWorld!.getTelemetry();
      }
    } catch {
      this.atlasWorld = null;
    }
    this.localToy = new ToyScene3D(localShell, true, this.tier);
    this.opponentToy = new ToyScene3D('cobalt', false, this.tier);
    this.localToy.scene.environment = this.envTex;
    this.opponentToy.scene.environment = this.envTex;

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      onContextLostChange?.(true);
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      onContextLostChange?.(false);
    });

    this.resize();
  }

  getQualityTier(): QualityTier {
    return this.tier;
  }

  setMode(mode: StageMode): void {
    this.mode = mode;
    this.localToy.setHeroIdle(mode === 'hero');
    if (mode !== 'solo') {
      this.localToy.setCloseupMode(false);
    }
  }

  setLocalShell(themeId: string): void {
    this.localToy.setShellTheme(themeId);
  }

  setOpponentShell(themeId: string): void {
    this.opponentToy.setShellTheme(themeId);
  }

  syncLocal(rings: readonly RingTransform[], jetLeft: number, jetRight: number): void {
    this.jetEnergy = Math.max(jetLeft, jetRight);
    this.localToy.syncState(rings, jetLeft, jetRight);
  }

  syncOpponent(rings: readonly RingTransform[], jetLeft: number, jetRight: number): void {
    this.opponentToy.syncState(rings, jetLeft, jetRight);
  }

  setSway(nx: number, ny: number): void {
    this.world.setSway(nx, ny);
    this.atlasWorld?.setSway(nx, ny);
    this.localToy.setSway(nx, ny);
  }

  getFps(): number {
    return this.currentFps;
  }

  isSoftwareRenderer(): boolean {
    return this.softwareRenderer;
  }

  resize(): void {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    this.width = Math.max(200, Math.floor(rect?.width || window.innerWidth));
    this.height = Math.max(200, Math.floor(rect?.height || window.innerHeight));
    this.renderer.setSize(this.width, this.height, false);
  }

  render(dt: number): void {
    if (this.contextLost) return;

    if (dt > 0 && dt < 0.5) {
      this.fpsSamples.push(1 / dt);
      if (this.fpsSamples.length > 30) this.fpsSamples.shift();
      this.currentFps = Math.round(
        this.fpsSamples.reduce((a, b) => a + b, 0) / this.fpsSamples.length
      );
    }

    const w = this.width;
    const h = this.height;
    const aspect = w / h;

    // 1. Full-screen backdrop (procedural AquaticWorld3D or experimental Atlas PoC)
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
    this.renderer.clear(true, true, true);
    if (this.atlasWorld) {
      this.atlasWorld.update(dt, aspect);
      this.renderer.render(this.atlasWorld.scene, this.atlasWorld.camera);
    } else {
      this.world.update(dt, aspect, this.jetEnergy);
      this.renderer.render(this.world.scene, this.world.camera);
    }
    this.renderer.clearDepth();

    // 2. Foreground 3D Waterful toy viewport(s)
    this.renderer.setScissorTest(true);

    if (this.mode === 'hero') {
      if (aspect >= 1.15) {
        const vx = Math.floor(w * 0.44);
        const vw = Math.floor(w * 0.54);
        this.renderViewport(this.localToy, vx, 0, vw, h, dt);
      } else {
        const topAreaH = Math.floor(h * 0.46);
        const bottomOffset = h - topAreaH - 6;
        this.renderViewport(this.localToy, 0, bottomOffset, w, topAreaH, dt);
      }
      return;
    }

    if (this.mode === 'solo') {
      const topPad = Math.min(72, Math.floor(h * 0.095));
      const botPad = Math.min(120, Math.floor(h * 0.155));
      this.renderViewport(this.localToy, 0, botPad, w, Math.max(160, h - topPad - botPad), dt);
      return;
    }

    // Online 1v1 harmonious balanced side-by-side composition
    if (aspect >= 1.15) {
      const isShortLandscape = h < 500;
      const topPad = isShortLandscape ? 52 : 76;
      const botPad = isShortLandscape ? 22 : 114;
      const availH = Math.max(180, h - topPad - botPad);
      const sideMargin = isShortLandscape ? Math.floor(w * 0.08) : Math.floor(w * 0.05);
      const innerW = w - sideMargin * 2;
      const leftW = Math.floor(innerW * 0.52);
      const rightW = innerW - leftW;
      this.renderViewport(this.localToy, sideMargin, botPad, leftW, availH, dt);
      this.renderViewport(
        this.opponentToy,
        sideMargin + leftW,
        botPad + Math.floor(availH * 0.03),
        rightW,
        Math.floor(availH * 0.94),
        dt
      );
    } else {
      // Mobile Portrait: large centered playable toy + crisp opponent PiP upper right
      const topPad = 112;
      const botPad = 114;
      const pipW = Math.floor(Math.min(92, w * 0.24));
      const pipH = Math.floor(pipW * 1.42);
      const pipX = w - pipW - 10;
      const pipY = h - topPad - pipH - 2;

      this.renderViewport(
        this.localToy,
        0,
        botPad,
        Math.floor(w * 0.96),
        Math.max(200, h - topPad - botPad),
        dt
      );

      this.renderer.setViewport(pipX, pipY, pipW, pipH);
      this.renderer.setScissor(pipX, pipY, pipW, pipH);
      this.renderer.clearDepth();
      this.opponentToy.update(dt, pipW / pipH);
      this.renderer.render(this.opponentToy.scene, this.opponentToy.camera);
    }
  }

  private renderViewport(
    toy: ToyScene3D,
    x: number,
    y: number,
    vw: number,
    vh: number,
    dt: number
  ): void {
    const safeW = Math.max(1, vw);
    const safeH = Math.max(1, vh);
    this.renderer.setViewport(x, y, safeW, safeH);
    this.renderer.setScissor(x, y, safeW, safeH);
    this.renderer.clearDepth();
    toy.update(dt, safeW / safeH);
    this.renderer.render(toy.scene, toy.camera);
  }

  dispose(): void {
    this.atlasWorld?.dispose();
    this.world.dispose();
    this.envTex.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
  }
}
