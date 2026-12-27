import * as THREE from 'three';
import type { RingTransform } from '@waterful/shared';
import { AquaticWorld3D, type QualityTier } from './AquaticWorld3D.js';
import { ToyScene3D } from './ToyScene3D.js';

export type StageMode = 'hero' | 'solo' | 'online';

export interface StagePerfStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  qualityTier: QualityTier;
  pixelRatio: number;
}

/**
 * Generates a smooth continuous equirectangular studio-aquatic PBR environment map
 * (zero external HDR download, zero harsh horizon reflection seams on curved plastics).
 * Combines a spherical sky-to-turquoise-to-abyss gradient with smooth Gaussian HDR
 * studio softbox lobes: overhead daylight, right warm key strip, left aqua rim strip,
 * and soft front fill.
 */
function createStudioAquaticEnvTexture(renderer: THREE.WebGLRenderer): THREE.DataTexture {
  const width = 256;
  const height = 128;

  const gl = renderer.getContext();
  const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  const canFloat = isWebGL2 && Boolean(gl.getExtension('OES_texture_float_linear'));

  const addLobe = (
    dx: number,
    dy: number,
    dz: number,
    lx: number,
    ly: number,
    lz: number,
    sharpness: number
  ): number => {
    const lLen = Math.hypot(lx, ly, lz);
    const dot = Math.max(0, (dx * lx + dy * ly + dz * lz) / lLen);
    return Math.pow(dot, sharpness);
  };

  if (canFloat) {
    const data = new Float32Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      const v = (y + 0.5) / height;
      const phi = (1 - v) * Math.PI; // 0 = zenith, PI = nadir
      const sinP = Math.sin(phi);
      const dy = Math.cos(phi);
      for (let x = 0; x < width; x++) {
        const u = (x + 0.5) / width;
        const theta = u * Math.PI * 2;
        const dx = sinP * Math.cos(theta);
        const dz = sinP * Math.sin(theta);

        // Smooth continuous spherical ambient gradient (restrained so plastic stays richly saturated)
        const up = dy * 0.5 + 0.5;
        let r = 0.02 + 0.06 * Math.pow(up, 1.5);
        let g = 0.08 + 0.16 * Math.pow(up, 1.3);
        let b = 0.14 + 0.22 * Math.pow(up, 1.15);

        // Overhead warm-neutral studio softbox
        const softTop = addLobe(dx, dy, dz, 0.0, 1.0, 0.28, 12.0);
        r += 1.05 * softTop;
        g += 1.18 * softTop;
        b += 1.24 * softTop;

        // Crisp front-right warm key strip reflector
        const keyStrip = addLobe(dx, dy, dz, 0.65, 0.42, 0.62, 28.0);
        r += 1.55 * keyStrip;
        g += 1.44 * keyStrip;
        b += 1.26 * keyStrip;

        // Crisp left cool aqua rim reflector
        const rimStrip = addLobe(dx, dy, dz, -0.78, 0.28, 0.32, 24.0);
        r += 0.38 * rimStrip;
        g += 1.05 * rimStrip;
        b += 1.32 * rimStrip;

        // Gentle front fill softbox (low so colors never wash out)
        const frontFill = addLobe(dx, dy, dz, -0.1, 0.12, 0.98, 9.0);
        r += 0.22 * frontFill;
        g += 0.30 * frontFill;
        b += 0.36 * frontFill;

        // Deep turquoise rear halo for translucent bezel glow
        const rearHalo = addLobe(dx, dy, dz, 0.0, 0.25, -0.95, 6.0);
        r += 0.08 * rearHalo;
        g += 0.36 * rearHalo;
        b += 0.48 * rearHalo;

        const o = (y * width + x) * 4;
        data[o] = r;
        data[o + 1] = g;
        data[o + 2] = b;
        data[o + 3] = 1.0;
      }
    }
    const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  // Safe universal UnsignedByteType fallback (SwiftShader / older WebGL contexts)
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const phi = (1 - v) * Math.PI;
    const sinP = Math.sin(phi);
    const dy = Math.cos(phi);
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const theta = u * Math.PI * 2;
      const dx = sinP * Math.cos(theta);
      const dz = sinP * Math.sin(theta);

      const up = dy * 0.5 + 0.5;
      let r = 0.03 + 0.09 * Math.pow(up, 1.5);
      let g = 0.10 + 0.19 * Math.pow(up, 1.3);
      let b = 0.16 + 0.24 * Math.pow(up, 1.15);

      const softTop = addLobe(dx, dy, dz, 0.0, 1.0, 0.28, 12.0);
      const keyStrip = addLobe(dx, dy, dz, 0.65, 0.42, 0.62, 28.0);
      const rimStrip = addLobe(dx, dy, dz, -0.78, 0.28, 0.32, 24.0);
      const frontFill = addLobe(dx, dy, dz, -0.1, 0.12, 0.98, 9.0);

      r += softTop * 0.52 + keyStrip * 0.72 + rimStrip * 0.18 + frontFill * 0.12;
      g += softTop * 0.58 + keyStrip * 0.68 + rimStrip * 0.48 + frontFill * 0.16;
      b += softTop * 0.62 + keyStrip * 0.60 + rimStrip * 0.62 + frontFill * 0.20;

      const o = (y * width + x) * 4;
      data[o] = Math.round(Math.min(1, r) * 255);
      data[o + 1] = Math.round(Math.min(1, g) * 255);
      data[o + 2] = Math.round(Math.min(1, b) * 255);
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Single WebGLRenderer combining:
 * 1. Full-screen client-side miniature AquaticWorld3D (sunbeams, sculpted seabed,
 *    organic branching coral wings, swaying flora, sculpted fish schools, depth motes & bubbles)
 * 2. One (hero / solo) or two (online 1v1) foreground 3D Waterful toy viewports
 *    via setViewport / setScissor with adaptive GPU quality, direct 3D pump raycasting,
 *    and graceful WebGL context-loss recovery.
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

  private localVp = { x: 0, y: 0, w: 1280, h: 720 };
  private raycaster = new THREE.Raycaster();
  private ndcPointer = new THREE.Vector2();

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
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.shadowMap.enabled = this.tier === 'high';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.autoClear = false;
    this.renderer.setScissorTest(true);

    // Smooth continuous HDR equirectangular IBL (zero external downloads, zero horizon seams)
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();
    this.envTex = this.buildEnvMap();

    this.world = new AquaticWorld3D(this.tier, reducedMotion);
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
      this.envTex.dispose();
      this.pmrem.dispose();
      this.pmrem = new THREE.PMREMGenerator(this.renderer);
      this.pmrem.compileEquirectangularShader();
      this.envTex = this.buildEnvMap();
      this.localToy.scene.environment = this.envTex;
      this.opponentToy.scene.environment = this.envTex;
      onContextLostChange?.(false);
    });

    this.resize();
  }

  private buildEnvMap(): THREE.Texture {
    const raw = createStudioAquaticEnvTexture(this.renderer);
    const env = this.pmrem.fromEquirectangular(raw).texture;
    raw.dispose();
    return env;
  }

  getQualityTier(): QualityTier {
    return this.tier;
  }

  getPerfStats(): StagePerfStats {
    return {
      fps: this.currentFps,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      qualityTier: this.tier,
      pixelRatio: this.renderer.getPixelRatio(),
    };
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

  /**
   * Raycasts a screen pointer coordinate against the local 3D toy's sculpted yellow
   * pump buttons so players can press the physical domes directly on the canvas.
   */
  hitTestLocalPump(clientX: number, clientY: number): 0 | 1 | null {
    if (this.mode === 'hero' || this.contextLost) return null;
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const pyBottom = rect.height - (clientY - rect.top);
    const vp = this.localVp;
    if (px < vp.x || px > vp.x + vp.w || pyBottom < vp.y || pyBottom > vp.y + vp.h) {
      return null;
    }

    this.ndcPointer.x = ((px - vp.x) / Math.max(1, vp.w)) * 2 - 1;
    this.ndcPointer.y = ((pyBottom - vp.y) / Math.max(1, vp.h)) * 2 - 1;
    this.raycaster.setFromCamera(this.ndcPointer, this.localToy.camera);
    const hits = this.raycaster.intersectObjects(this.localToy.getPumpHitTargets(), true);
    if (hits.length > 0) {
      const side = hits[0].object.userData?.pumpSide;
      if (side === 0 || side === 1) return side;
    }
    return null;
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

    // 1. Full-screen layered miniature aquatic world backdrop
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
    this.renderer.clear(true, true, true);
    this.world.update(dt, aspect, this.jetEnergy);
    this.renderer.render(this.world.scene, this.world.camera);
    this.renderer.clearDepth();

    // 2. Foreground 3D Waterful toy viewport(s)
    this.renderer.setScissorTest(true);

    if (this.mode === 'hero') {
      if (aspect >= 1.15) {
        const vx = Math.floor(w * 0.44);
        const vw = Math.floor(w * 0.54);
        this.renderViewport(this.localToy, vx, 0, vw, h, dt, true);
      } else {
        const topAreaH = Math.floor(h * 0.46);
        const bottomOffset = h - topAreaH - 6;
        this.renderViewport(this.localToy, 0, bottomOffset, w, topAreaH, dt, true);
      }
      return;
    }

    if (this.mode === 'solo') {
      const topPad = Math.min(72, Math.floor(h * 0.095));
      const botPad = Math.min(116, Math.floor(h * 0.145));
      this.renderViewport(this.localToy, 0, botPad, w, Math.max(160, h - topPad - botPad), dt, true);
      return;
    }

    // Online 1v1 harmonious balanced side-by-side composition
    if (aspect >= 1.15) {
      const isShortLandscape = h < 500;
      const topPad = isShortLandscape ? 50 : 76;
      const botPad = isShortLandscape ? 18 : 102;
      const availH = Math.max(180, h - topPad - botPad);
      const sideMargin = isShortLandscape ? Math.floor(w * 0.08) : Math.floor(w * 0.05);
      const innerW = w - sideMargin * 2;
      const leftW = Math.floor(innerW * 0.52);
      const rightW = innerW - leftW;
      this.renderViewport(this.localToy, sideMargin, botPad, leftW, availH, dt, true);
      this.renderViewport(
        this.opponentToy,
        sideMargin + leftW,
        botPad + Math.floor(availH * 0.03),
        rightW,
        Math.floor(availH * 0.94),
        dt,
        false
      );
    } else {
      // Mobile Portrait: large centered playable toy + crisp opponent PiP upper right
      const topPad = 112;
      const botPad = 112;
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
        dt,
        true
      );

      this.renderViewport(this.opponentToy, pipX, pipY, pipW, pipH, dt, false);
    }
  }

  private renderViewport(
    toy: ToyScene3D,
    x: number,
    y: number,
    vw: number,
    vh: number,
    dt: number,
    isLocal: boolean
  ): void {
    const safeW = Math.max(1, vw);
    const safeH = Math.max(1, vh);
    if (isLocal) {
      this.localVp = { x, y, w: safeW, h: safeH };
    }
    this.renderer.setViewport(x, y, safeW, safeH);
    this.renderer.setScissor(x, y, safeW, safeH);
    this.renderer.clearDepth();
    toy.update(dt, safeW / safeH);
    this.renderer.render(toy.scene, toy.camera);
  }

  dispose(): void {
    this.localToy.dispose();
    this.opponentToy.dispose();
    this.world.dispose();
    this.envTex.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
  }
}
