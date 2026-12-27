import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { RingTransform } from '@waterful/shared';
import { AquaticWorld3D, type QualityTier } from './AquaticWorld3D.js';
import { ToyScene3D } from './ToyScene3D.js';

export type StageMode = 'hero' | 'solo' | 'online';

/**
 * Single WebGLRenderer combining:
 * 1. Full-screen client-side miniature AquaticWorld3D (sunbeams, swaying flora,
 *    ambient tropical fish schools, depth dust & bubble streams)
 * 2. One (hero / solo) or two (online 1v1) foreground 3D Waterful toy viewports
 *    via setViewport / setScissor with adaptive GPU quality and context-loss recovery.
 */
export class StageRenderer {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private pmrem: THREE.PMREMGenerator;
  private envTex: THREE.Texture;

  readonly world: AquaticWorld3D;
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
      ((navigator as unknown as { deviceMemory: number }).deviceMemory <= 4);

    this.tier = this.softwareRenderer ? 'low' : lowMem ? 'medium' : 'high';

    this.renderer.setPixelRatio(
      this.tier === 'low' ? 1 : Math.min(window.devicePixelRatio || 1, this.tier === 'medium' ? 1.5 : 2)
    );
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = this.tier === 'high';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.autoClear = false;
    this.renderer.setScissorTest(true);

    // Lightweight PBR environment reflections (no external HDR downloads required)
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTex = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    this.world = new AquaticWorld3D(this.tier, reducedMotion);
    this.localToy = new ToyScene3D(localShell, true, this.tier);
    this.opponentToy = new ToyScene3D('cobalt', false, this.tier);
    this.localToy.scene.environment = this.envTex;
    this.opponentToy.scene.environment = this.envTex;

    // Graceful WebGL context-loss recovery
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

    // 1. Render full-screen miniature aquatic world backdrop first
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
    this.renderer.clear(true, true, true);
    this.world.update(dt, aspect, this.jetEnergy);
    this.renderer.render(this.world.scene, this.world.camera);
    this.renderer.clearDepth();

    // 2. Render foreground 3D Waterful toy viewport(s) seamlessly over the aquatic world
    this.renderer.setScissorTest(true);

    if (this.mode === 'hero') {
      if (aspect >= 1.15) {
        const vx = Math.floor(w * 0.44);
        const vw = Math.floor(w * 0.54);
        this.renderViewport(this.localToy, vx, 0, vw, h, dt);
      } else {
        // Mobile Portrait: showcase floating toy cleanly in upper 48% above the menu card
        const topAreaH = Math.floor(h * 0.46);
        const bottomOffset = h - topAreaH - 6;
        this.renderViewport(this.localToy, 0, bottomOffset, w, topAreaH, dt);
      }
      return;
    }

    if (this.mode === 'solo') {
      const topPad = Math.min(68, Math.floor(h * 0.095));
      const botPad = Math.min(112, Math.floor(h * 0.145));
      this.renderViewport(this.localToy, 0, botPad, w, Math.max(160, h - topPad - botPad), dt);
      return;
    }

    // Online 1v1 dual-viewport scissor rendering
    if (aspect >= 1.15) {
      const isShortLandscape = h < 500;
      const topPad = isShortLandscape ? 50 : 68;
      const botPad = isShortLandscape ? 16 : 104;
      const availH = Math.max(180, h - topPad - botPad);
      const leftW = Math.floor(w * 0.53);
      const rightW = w - leftW;
      this.renderViewport(this.localToy, 0, botPad, leftW, availH, dt);
      this.renderViewport(
        this.opponentToy,
        leftW,
        botPad + Math.floor(availH * 0.04),
        rightW,
        Math.floor(availH * 0.92),
        dt
      );
    } else {
      // Mobile Portrait: large playable toy + live 3D PiP opponent cleanly tucked in upper right
      const topPad = 112;
      const botPad = 108;
      const pipW = Math.floor(Math.min(92, w * 0.24));
      const pipH = Math.floor(pipW * 1.44);
      const pipX = w - pipW - 10;
      const pipY = h - topPad - pipH - 2;

      this.renderViewport(
        this.localToy,
        0,
        botPad,
        Math.floor(w * 0.94),
        Math.max(200, h - topPad - botPad),
        dt
      );

      // Render crisp opponent PiP over subtle translucent depth frame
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
    this.world.dispose();
    this.envTex.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
  }
}
