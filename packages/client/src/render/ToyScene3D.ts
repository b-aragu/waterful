import * as THREE from 'three';
import {
  CHAMBER,
  NOZZLE_X,
  NOZZLE_Y,
  PEDESTAL_HEIGHT,
  PEDESTAL_RADIUS,
  PEG_BASE_Y,
  PEG_POSITIONS,
  PEG_RADIUS,
  PEG_TIP_Y,
  R_MAJOR,
  R_TUBE,
  RING_COLORS,
  RING_COUNT,
  SHELL_THEMES,
  type RingTransform,
} from '@waterful/shared/core';
import type { QualityTier } from './AquaticWorld3D.js';
import {
  createAcrylicGlassMaterial,
  createBrandBadgeNormalMap,
  createBrandBadgeTexture,
  createBubbleMaterial,
  createButtonBumpMap,
  createCausticsMaterial,
  createJetPlumeMaterial,
  createPlasticNormalMap,
  createPlasticRoughnessMap,
  createRingRoughnessMap,
  createSoftShadowTexture,
  createWaterSurfaceMaterial,
} from './WaterShaders.js';

interface Bubble {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  r: number;
  phase: number;
}

interface Sparkle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  spin: number;
}

interface Shockwave {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  side: 0 | 1;
}

const CHAMBER_CENTER_Y = CHAMBER.HEIGHT * 0.5;
const BUTTON_REST_Z = CHAMBER.MAX_Z + 0.60;

function createRoundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

// Rich calibrated vintage TOMY molded ABS tones (deep saturation under ACES tone mapping)
const TOY_PALETTE: Record<string, { shell: string; trim: string; bezel: string; seam: string }> = {
  coral: { shell: '#c82d32', trim: '#df4d49', bezel: '#f7dfd9', seam: '#701619' },
  cobalt: { shell: '#14589f', trim: '#2c84d6', bezel: '#dcecf8', seam: '#09345e' },
  teal: { shell: '#0c6b72', trim: '#22a39e', bezel: '#d8f3f0', seam: '#063b40' },
  amber: { shell: '#bd5a0b', trim: '#df881f', bezel: '#faead0', seam: '#6e3204' },
};

export type CloseupTarget = 'none' | 'water' | 'casing' | 'rings' | 'button';

/**
 * Studio product-grade 3D recreation of the vintage handheld Waterful ring toss toy.
 * All chamber coordinates, pegs, nozzles, and rings match Rapier 3D 1:1.
 */
export class ToyScene3D {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly root = new THREE.Group();

  private tier: QualityTier;
  private bubbleCount: number;
  private ringMeshes: THREE.Mesh[] = [];
  private ringMats: THREE.MeshPhysicalMaterial[] = [];
  private ringShadows: THREE.Mesh[] = [];
  private pumpButtons: THREE.Group[] = [];
  private pumpCapMats: THREE.MeshPhysicalMaterial[] = [];
  private pumpWellAoMats: THREE.MeshBasicMaterial[] = [];
  private pumpPress = [0, 0];
  private jetValues = [0, 0];
  private jetPlumes: THREE.ShaderMaterial[] = [];
  private jetLights: THREE.PointLight[] = [];
  private causticsMat: THREE.ShaderMaterial;
  private waterSurfaceMat: THREE.ShaderMaterial;
  private bubbleMesh: THREE.InstancedMesh;
  private bubbles: Bubble[] = [];
  private dummy = new THREE.Object3D();
  private sparkles: Sparkle[] = [];
  private shockwaves: Shockwave[] = [];
  private shockCooldown = [0, 0];
  private casingMat: THREE.MeshPhysicalMaterial;
  private trimMat: THREE.MeshPhysicalMaterial;
  private bezelMat: THREE.MeshPhysicalMaterial;
  private seamMat: THREE.MeshStandardMaterial;
  private time = 0;
  private recoilY = 0;
  private victoryActive = false;
  private victoryTimer = 0;
  private closeupTarget: CloseupTarget = 'none';
  private isHeroIdle = false;
  private targetSwayX = 0;
  private targetSwayY = 0;

  // Shared particle geometries & reusable materials (zero per-burst GPU leaks!)
  private sparkleGeo = new THREE.OctahedronGeometry(0.11, 0);
  private confettiGeo = new THREE.BoxGeometry(0.14, 0.22, 0.03);
  private shockGeo = new THREE.TorusGeometry(0.28, 0.032, 8, 30);
  private celebrationMats: THREE.MeshBasicMaterial[] = [];

  constructor(shellThemeId = 'coral', isHeroIdle = false, tier: QualityTier = 'high') {
    this.isHeroIdle = isHeroIdle;
    this.tier = tier;
    this.bubbleCount = tier === 'low' ? 64 : tier === 'medium' ? 96 : 140;

    this.camera = new THREE.PerspectiveCamera(35, 0.72, 0.1, 60);
    this.camera.position.set(0, 3.4, 16.8);
    this.camera.lookAt(0, 2.55, 0);

    this.scene.add(this.root);

    for (const hex of RING_COLORS) {
      this.celebrationMats.push(new THREE.MeshBasicMaterial({ color: hex }));
    }

    // Balanced studio product 3-point lighting with crisp saturation & rim separation
    const hemi = new THREE.HemisphereLight('#d8f4ff', '#072840', 0.56);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight('#fff1da', 1.22);
    key.position.set(5.4, 9.8, 11.4);
    if (tier === 'high') {
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.camera.near = 2;
      key.shadow.camera.far = 28;
      key.shadow.camera.left = -5;
      key.shadow.camera.right = 5;
      key.shadow.camera.top = 9.5;
      key.shadow.camera.bottom = -3;
      key.shadow.bias = -0.0005;
    }
    this.scene.add(key);

    const rim = new THREE.DirectionalLight('#5fdfff', 0.85);
    rim.position.set(-7.6, 5.8, -5.8);
    this.scene.add(rim);

    const fill = new THREE.PointLight('#89d8f8', 0.30, 22);
    fill.position.set(-1.5, 5.8, 7.0);
    this.scene.add(fill);

    // Reactive underwater nozzle uplights
    for (let j = 0; j < 2; j++) {
      const jl = new THREE.PointLight('#7cf0ff', 0, 6.5);
      jl.position.set(NOZZLE_X[j], 0.9, 0.25);
      this.root.add(jl);
      this.jetLights.push(jl);
    }

    const pal = TOY_PALETTE[shellThemeId] ?? TOY_PALETTE.coral;
    const roughnessMap = createPlasticRoughnessMap();
    const normalMap = createPlasticNormalMap();

    this.casingMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(pal.shell),
      roughness: 0.22,
      roughnessMap,
      normalMap,
      normalScale: new THREE.Vector2(0.065, 0.065),
      metalness: 0.02,
      ior: 1.52,
      clearcoat: 0.94,
      clearcoatRoughness: 0.11,
      reflectivity: 0.84,
      envMapIntensity: 0.58,
    });

    this.trimMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(pal.trim),
      roughness: 0.24,
      normalMap,
      normalScale: new THREE.Vector2(0.045, 0.045),
      clearcoat: 0.82,
      clearcoatRoughness: 0.16,
      ior: 1.50,
      envMapIntensity: 0.48,
    });

    this.bezelMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(pal.bezel),
      roughness: 0.18,
      ior: 1.50,
      clearcoat: 0.85,
      clearcoatRoughness: 0.10,
      transparent: true,
      opacity: 0.92,
      envMapIntensity: 0.62,
    });

    this.seamMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(pal.seam),
      roughness: 0.44,
      metalness: 0.04,
    });

    this.causticsMat = createCausticsMaterial();
    this.waterSurfaceMat = createWaterSurfaceMaterial();

    this.buildCasing();
    this.buildChamber();
    this.buildPegs();
    this.buildNozzlesAndJets();
    this.buildRings();
    this.buildPumpButtons();

    // Instanced optical Fresnel underwater bubbles
    const bubGeo = new THREE.SphereGeometry(0.072, 12, 10);
    const bubMat = createBubbleMaterial('#e8fcff', 0.92);
    this.bubbleMesh = new THREE.InstancedMesh(bubGeo, bubMat, this.bubbleCount);
    this.bubbleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const ambientCount = Math.min(28, Math.floor(this.bubbleCount * 0.28));
    for (let i = 0; i < this.bubbleCount; i++) {
      this.bubbles.push({
        active: i < ambientCount,
        x: (Math.random() - 0.5) * (CHAMBER.WIDTH - 0.4),
        y: Math.random() * (CHAMBER.HEIGHT - 0.6),
        z: (Math.random() - 0.5) * 0.88,
        vx: 0,
        vy: 0.42 + Math.random() * 0.65,
        r: 0.40 + Math.random() * 0.68,
        phase: Math.random() * Math.PI * 2,
      });
    }
    this.root.add(this.bubbleMesh);

    this.buildAcrylicWindow();
  }

  getPumpHitTargets(): THREE.Object3D[] {
    return this.pumpButtons;
  }

  setShellTheme(themeId: string): void {
    const pal = TOY_PALETTE[themeId] ?? {
      shell: (SHELL_THEMES.find((t) => t.id === themeId) ?? SHELL_THEMES[0]).color,
      trim: (SHELL_THEMES.find((t) => t.id === themeId) ?? SHELL_THEMES[0]).trim,
      bezel: '#f5fbff',
      seam: '#1a2f44',
    };
    this.casingMat.color.set(pal.shell);
    this.trimMat.color.set(pal.trim);
    this.bezelMat.color.set(pal.bezel);
    this.seamMat.color.set(pal.seam);
  }

  setHeroIdle(idle: boolean): void {
    this.isHeroIdle = idle;
  }

  setCloseupMode(enabled: boolean): void {
    this.closeupTarget = enabled ? 'water' : 'none';
  }

  setCloseupTarget(target: CloseupTarget): void {
    this.closeupTarget = target;
  }

  startVictoryCelebration(): void {
    this.victoryActive = true;
    this.victoryTimer = 0;
    this.spawnCelebrationBurst(0, '#ffd23f', 18);
    this.spawnCelebrationBurst(1, '#2ee68a', 18);
  }

  stopVictoryCelebration(): void {
    this.victoryActive = false;
  }

  private buildCasing(): void {
    const outerW = 7.30;
    const outerH = 11.15;
    const outerCenterY = 2.82;

    // Thick beveled injection-molded outer shell with window cutout
    const shape = createRoundedRectShape(outerW, outerH, 1.22);
    const winHole = new THREE.Path();
    const hw = CHAMBER.WIDTH / 2 + 0.04;
    const bot = CHAMBER.MIN_Y - outerCenterY - 0.04;
    const top = CHAMBER.MAX_Y - outerCenterY + 0.04;
    const wr = 0.44;
    winHole.moveTo(-hw + wr, bot);
    winHole.lineTo(hw - wr, bot);
    winHole.quadraticCurveTo(hw, bot, hw, bot + wr);
    winHole.lineTo(hw, top - wr);
    winHole.quadraticCurveTo(hw, top, hw - wr, top);
    winHole.lineTo(-hw + wr, top);
    winHole.quadraticCurveTo(-hw, top, -hw, top - wr);
    winHole.lineTo(-hw, bot + wr);
    winHole.quadraticCurveTo(-hw, bot, -hw + wr, bot);
    shape.holes.push(winHole);

    const shellGeo = new THREE.ExtrudeGeometry(shape, {
      depth: CHAMBER.DEPTH + 0.56,
      bevelEnabled: true,
      bevelThickness: 0.24,
      bevelSize: 0.22,
      bevelSegments: 5,
      curveSegments: 20,
    });
    shellGeo.center();
    const shell = new THREE.Mesh(shellGeo, this.casingMat);
    shell.position.set(0, outerCenterY, -0.02);
    this.root.add(shell);

    // Flush recessed molded parting-line collar (no protruding step in macro view!)
    const seamShape = createRoundedRectShape(outerW + 0.26, outerH + 0.26, 1.35);
    const seamHole = createRoundedRectShape(outerW + 0.02, outerH + 0.02, 1.22);
    seamShape.holes.push(seamHole);
    const seamGeo = new THREE.ExtrudeGeometry(seamShape, {
      depth: 0.045,
      bevelEnabled: false,
      curveSegments: 18,
    });
    seamGeo.center();
    const seam = new THREE.Mesh(seamGeo, this.seamMat);
    seam.position.set(0, outerCenterY, -0.14);
    this.root.add(seam);

    // Solid flush back casing plate behind chamber
    const backShape = createRoundedRectShape(outerW - 0.14, outerH - 0.14, 1.10);
    const backGeo = new THREE.ExtrudeGeometry(backShape, {
      depth: 0.26,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.06,
      bevelSegments: 2,
    });
    backGeo.center();
    const back = new THREE.Mesh(backGeo, this.casingMat);
    back.position.set(0, outerCenterY, -CHAMBER.DEPTH / 2 - 0.34);
    this.root.add(back);

    // Translucent aqua-tinted inner window liner so cavity walls read as optically wet
    const linerMat = new THREE.MeshPhysicalMaterial({
      color: '#5ec8e5',
      roughness: 0.16,
      clearcoat: 0.9,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
    });
    for (const s of [-1, 1]) {
      const liner = new THREE.Mesh(
        new THREE.PlaneGeometry(CHAMBER.DEPTH + 0.36, CHAMBER.HEIGHT + 0.04),
        linerMat
      );
      liner.rotation.y = Math.PI / 2;
      liner.position.set(s * (CHAMBER.WIDTH / 2 + 0.03), CHAMBER_CENTER_Y, 0.14);
      this.root.add(liner);
    }

    // Contoured lower button-deck panel framing the two sculpted pump domes
    const deckShape = createRoundedRectShape(6.18, 2.30, 1.04);
    const deckGeo = new THREE.ExtrudeGeometry(deckShape, {
      depth: 0.10,
      bevelEnabled: true,
      bevelThickness: 0.035,
      bevelSize: 0.04,
      bevelSegments: 3,
      curveSegments: 16,
    });
    deckGeo.center();
    const deck = new THREE.Mesh(deckGeo, this.trimMat);
    deck.position.set(0, -1.44, CHAMBER.MAX_Z + 0.52);
    this.root.add(deck);

    // Translucent recessed window bezel frame
    const bezelShape = createRoundedRectShape(CHAMBER.WIDTH + 0.40, CHAMBER.HEIGHT + 0.40, 0.54);
    const bezelHole = new THREE.Path();
    const bhw = CHAMBER.WIDTH / 2;
    const bhh = CHAMBER.HEIGHT / 2;
    bezelHole.moveTo(-bhw + 0.40, -bhh);
    bezelHole.lineTo(bhw - 0.40, -bhh);
    bezelHole.quadraticCurveTo(bhw, -bhh, bhw, -bhh + 0.40);
    bezelHole.lineTo(bhw, bhh - 0.40);
    bezelHole.quadraticCurveTo(bhw, bhh, bhw - 0.40, bhh);
    bezelHole.lineTo(-bhw + 0.40, bhh);
    bezelHole.quadraticCurveTo(-bhw, bhh, -bhw, bhh - 0.40);
    bezelHole.lineTo(-bhw, -bhh + 0.40);
    bezelHole.quadraticCurveTo(-bhw, -bhh, -bhw + 0.40, -bhh);
    bezelShape.holes.push(bezelHole);

    const bezelGeo = new THREE.ExtrudeGeometry(bezelShape, {
      depth: 0.20,
      bevelEnabled: true,
      bevelThickness: 0.065,
      bevelSize: 0.055,
      bevelSegments: 3,
    });
    bezelGeo.center();
    const bezel = new THREE.Mesh(bezelGeo, this.bezelMat);
    bezel.position.set(0, CHAMBER_CENTER_Y, CHAMBER.MAX_Z + 0.30);
    this.root.add(bezel);

    // Authentic molded recessed corner bezel fasteners (subtle countersunk collar + slot)
    const screwMat = new THREE.MeshStandardMaterial({ color: '#c4dce8', roughness: 0.28, metalness: 0.52 });
    const slotMat = new THREE.MeshBasicMaterial({ color: '#2b3e4f' });
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const cx = sx * 3.16;
        const cy = CHAMBER_CENTER_Y + sy * 3.84;
        const cz = CHAMBER.MAX_Z + 0.49;
        const collar = new THREE.Mesh(new THREE.RingGeometry(0.072, 0.108, 16), this.seamMat);
        collar.position.set(cx, cy, cz - 0.005);
        this.root.add(collar);
        const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.04, 14), screwMat);
        screw.rotation.x = Math.PI / 2;
        screw.position.set(cx, cy, cz);
        this.root.add(screw);
        const slot = new THREE.Mesh(new THREE.PlaneGeometry(0.10, 0.018), slotMat);
        slot.position.set(cx, cy, cz + 0.022);
        slot.rotation.z = sx * sy * 0.55;
        this.root.add(slot);
      }
    }

    // Sculpted vintage top silicone water fill-plug + collar + beveled thumb tab
    const capMat = new THREE.MeshPhysicalMaterial({
      color: '#eff6fa',
      roughness: 0.34,
      clearcoat: 0.55,
      ior: 1.46,
    });
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.47, 0.52, 0.14, 28), this.trimMat);
    collar.position.set(0, outerCenterY + outerH / 2 + 0.15, -0.02);
    this.root.add(collar);
    const gasket = new THREE.Mesh(new THREE.TorusGeometry(0.37, 0.042, 10, 28), this.seamMat);
    gasket.rotation.x = Math.PI / 2;
    gasket.position.set(0, outerCenterY + outerH / 2 + 0.22, -0.02);
    this.root.add(gasket);

    const stopperPts: THREE.Vector2[] = [
      new THREE.Vector2(0.36, 0.0),
      new THREE.Vector2(0.36, 0.10),
      new THREE.Vector2(0.34, 0.20),
      new THREE.Vector2(0.28, 0.26),
      new THREE.Vector2(0.16, 0.285),
      new THREE.Vector2(0.0, 0.29),
    ];
    const stopperGeo = new THREE.LatheGeometry(stopperPts, 28);
    stopperGeo.computeVertexNormals();
    const cap = new THREE.Mesh(stopperGeo, capMat);
    cap.position.set(0, outerCenterY + outerH / 2 + 0.20, -0.02);
    this.root.add(cap);

    const tabShape = createRoundedRectShape(0.44, 0.18, 0.07);
    const tabGeo = new THREE.ExtrudeGeometry(tabShape, {
      depth: 0.06,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.018,
      bevelSegments: 2,
    });
    tabGeo.center();
    const thumbTab = new THREE.Mesh(tabGeo, capMat);
    thumbTab.rotation.x = Math.PI / 2;
    thumbTab.position.set(0.30, outerCenterY + outerH / 2 + 0.27, -0.02);
    this.root.add(thumbTab);

    // Soft ambient atmospheric backing shadow behind the toy
    const glowTex = createSoftShadowTexture();
    const backShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(10.8, 14.6),
      new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, opacity: 0.40, depthWrite: false })
    );
    backShadow.position.set(0.2, outerCenterY - 0.35, -CHAMBER.DEPTH / 2 - 1.15);
    this.root.add(backShadow);

    // Side molded ergonomic grip ridges
    for (const s of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        const ridge = new THREE.Mesh(new THREE.CapsuleGeometry(0.082, 0.54, 6, 10), this.trimMat);
        ridge.position.set(s * (outerW / 2 + 0.19), -1.35 + i * 0.36, 0.0);
        ridge.rotation.x = Math.PI / 2;
        this.root.add(ridge);
      }
    }

    // Raised PBR-lit embossed WATERFUL nameplate flush on the upper casing bezel
    const badgeTex = createBrandBadgeTexture();
    const badgeNormal = createBrandBadgeNormalMap();
    const badgeMat = new THREE.MeshPhysicalMaterial({
      map: badgeTex,
      normalMap: badgeNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      transparent: true,
      roughness: 0.20,
      clearcoat: 0.95,
      clearcoatRoughness: 0.10,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const badge = new THREE.Mesh(new THREE.PlaneGeometry(3.62, 0.79), badgeMat);
    badge.position.set(0, 8.06, CHAMBER.MAX_Z + 0.525);
    this.root.add(badge);
  }

  private buildChamber(): void {
    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(CHAMBER.WIDTH, CHAMBER.HEIGHT), this.causticsMat);
    backWall.position.set(0, CHAMBER_CENTER_Y, CHAMBER.MIN_Z);
    this.root.add(backWall);

    const sideWallMat = new THREE.MeshPhysicalMaterial({
      color: '#259ec9',
      roughness: 0.14,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
    });
    for (const s of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.PlaneGeometry(CHAMBER.DEPTH, CHAMBER.HEIGHT), sideWallMat);
      side.position.set(s * (CHAMBER.WIDTH / 2), CHAMBER_CENTER_Y, 0);
      side.rotation.y = Math.PI / 2;
      this.root.add(side);
    }

    // Smooth curved molded dual-valley floor saddle funneling toward left/right nozzles (±1.95)
    // Replaces the earlier 4-sided floating pyramid and matches Rapier ramp geometry visually.
    const floorMat = new THREE.MeshPhysicalMaterial({
      color: '#116d94',
      roughness: 0.20,
      clearcoat: 0.82,
      clearcoatRoughness: 0.12,
      ior: 1.49,
    });
    const saddle = new THREE.Shape();
    saddle.moveTo(-CHAMBER.WIDTH / 2, -0.34);
    saddle.lineTo(CHAMBER.WIDTH / 2, -0.34);
    saddle.lineTo(CHAMBER.WIDTH / 2, 0.22);
    saddle.quadraticCurveTo(2.48, 0.02, NOZZLE_X[1], 0.0);
    saddle.quadraticCurveTo(1.25, 0.0, 0.65, 0.06);
    saddle.quadraticCurveTo(0.0, 0.28, -0.65, 0.06);
    saddle.quadraticCurveTo(-1.25, 0.0, NOZZLE_X[0], 0.0);
    saddle.quadraticCurveTo(-2.48, 0.02, -CHAMBER.WIDTH / 2, 0.22);
    saddle.closePath();

    const saddleGeo = new THREE.ExtrudeGeometry(saddle, {
      depth: CHAMBER.DEPTH,
      bevelEnabled: false,
      curveSegments: 14,
    });
    saddleGeo.translate(0, 0, -CHAMBER.DEPTH / 2);
    const floorSaddle = new THREE.Mesh(saddleGeo, floorMat);
    floorSaddle.receiveShadow = this.tier === 'high';
    this.root.add(floorSaddle);

    // High-resolution smooth dynamic water surface meniscus with realistic top air gap
    const surfGeo = new THREE.PlaneGeometry(CHAMBER.WIDTH - 0.04, CHAMBER.DEPTH - 0.04, 48, 10);
    surfGeo.rotateX(-Math.PI / 2);
    const waterSurface = new THREE.Mesh(surfGeo, this.waterSurfaceMat);
    waterSurface.position.set(0, CHAMBER.MAX_Y - 0.28, 0);
    this.root.add(waterSurface);
  }

  private buildPegs(): void {
    const pedestalMat = new THREE.MeshPhysicalMaterial({
      color: '#f2fafd',
      roughness: 0.16,
      clearcoat: 0.94,
      clearcoatRoughness: 0.10,
      ior: 1.50,
      envMapIntensity: 1.18,
    });

    const pegShaftMat = new THREE.MeshPhysicalMaterial({
      color: '#fbfeff',
      roughness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.07,
      ior: 1.50,
      emissive: '#38bdf8',
      emissiveIntensity: 0.04,
      envMapIntensity: 1.22,
    });

    const stripeMat = new THREE.MeshPhysicalMaterial({
      color: '#f4475b',
      roughness: 0.20,
      clearcoat: 0.85,
    });

    const shadowTex = createSoftShadowTexture();

    // Sculpted vintage lathe profile matching Rapier pedestal & peg capsule dimensions 1:1
    const pts: THREE.Vector2[] = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(PEDESTAL_RADIUS * 1.14, 0.0),
      new THREE.Vector2(PEDESTAL_RADIUS * 1.08, 0.14),
      new THREE.Vector2(PEDESTAL_RADIUS * 0.96, PEDESTAL_HEIGHT - 0.10),
      new THREE.Vector2(PEDESTAL_RADIUS * 0.98, PEDESTAL_HEIGHT - 0.03),
      new THREE.Vector2(PEDESTAL_RADIUS * 0.85, PEDESTAL_HEIGHT + 0.01),
      new THREE.Vector2(PEG_RADIUS * 1.18, PEDESTAL_HEIGHT + 0.04),
      new THREE.Vector2(PEG_RADIUS * 1.06, PEDESTAL_HEIGHT + 0.20),
      new THREE.Vector2(PEG_RADIUS * 0.96, PEG_TIP_Y - 0.06),
    ];
    for (let i = 0; i <= 10; i++) {
      const a = (i / 10) * (Math.PI / 2);
      pts.push(new THREE.Vector2(Math.cos(a) * PEG_RADIUS * 0.96, PEG_TIP_Y + Math.sin(a) * PEG_RADIUS));
    }
    const pegGeo = new THREE.LatheGeometry(pts, 28);
    pegGeo.computeVertexNormals();

    for (const px of PEG_POSITIONS) {
      const peg = new THREE.Mesh(pegGeo, pegShaftMat);
      peg.position.set(px, 0, 0);
      peg.castShadow = this.tier === 'high';
      peg.receiveShadow = this.tier === 'high';
      this.root.add(peg);

      const skirt = new THREE.Mesh(
        new THREE.CylinderGeometry(PEDESTAL_RADIUS * 1.02, PEDESTAL_RADIUS * 1.14, 0.22, 24),
        pedestalMat
      );
      skirt.position.set(px, 0.11, 0);
      this.root.add(skirt);

      // Soft contact AO ring anchoring pedestal cleanly onto the molded floor saddle
      const ao = new THREE.Mesh(
        new THREE.PlaneGeometry(PEDESTAL_RADIUS * 2.9, PEDESTAL_RADIUS * 2.4),
        new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.42, depthWrite: false })
      );
      ao.rotation.x = -Math.PI / 2;
      ao.position.set(px, 0.018, 0);
      this.root.add(ao);

      // Painted retro red aiming band near peg tip
      const tipBand = new THREE.Mesh(
        new THREE.CylinderGeometry(PEG_RADIUS * 1.01, PEG_RADIUS * 1.01, 0.15, 22),
        stripeMat
      );
      tipBand.position.set(px, PEG_TIP_Y - 0.28, 0);
      this.root.add(tipBand);
    }
  }

  private buildNozzlesAndJets(): void {
    const nozzleMat = new THREE.MeshPhysicalMaterial({
      color: '#0a4866',
      roughness: 0.22,
      clearcoat: 0.72,
      ior: 1.48,
    });
    const holeMat = new THREE.MeshBasicMaterial({ color: '#021a26' });

    for (let j = 0; j < 2; j++) {
      const nx = NOZZLE_X[j];
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.44, 0.19, 24), nozzleMat);
      base.position.set(nx, NOZZLE_Y, 0);
      this.root.add(base);

      const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.145, 0.21, 18), holeMat);
      bore.position.set(nx, NOZZLE_Y + 0.02, 0);
      this.root.add(bore);

      // Ascending tapered pressure jet plume
      const plumeMat = createJetPlumeMaterial();
      this.jetPlumes.push(plumeMat);
      const plumeGeo = new THREE.PlaneGeometry(2.0, 5.6, 1, 1);
      plumeGeo.translate(0, 2.8, 0);
      const plume = new THREE.Mesh(plumeGeo, plumeMat);
      plume.position.set(nx, NOZZLE_Y + 0.05, 0.04);
      this.root.add(plume);
    }
  }

  private buildRings(): void {
    const ringGeo = new THREE.TorusGeometry(R_MAJOR, R_TUBE, 24, 48);
    ringGeo.rotateX(Math.PI / 2);

    const ringRoughness = createRingRoughnessMap();
    const shadowTex = createSoftShadowTexture();

    for (let i = 0; i < RING_COUNT; i++) {
      const mat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(RING_COLORS[i]),
        roughness: 0.15,
        roughnessMap: ringRoughness,
        metalness: 0.02,
        ior: 1.50,
        clearcoat: 1.0,
        clearcoatRoughness: 0.07,
        reflectivity: 0.90,
        envMapIntensity: 0.65,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.castShadow = this.tier === 'high';
      mesh.receiveShadow = this.tier === 'high';
      this.root.add(mesh);
      this.ringMeshes.push(mesh);
      this.ringMats.push(mat);

      const shadow = new THREE.Mesh(
        new THREE.PlaneGeometry(1.18, 0.56),
        new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.36, depthWrite: false })
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.set(0, 0.028, 0);
      this.root.add(shadow);
      this.ringShadows.push(shadow);
    }
  }

  private buildPumpButtons(): void {
    const housingMat = new THREE.MeshPhysicalMaterial({
      color: '#121924',
      roughness: 0.44,
      metalness: 0.10,
    });
    const bezelRimMat = new THREE.MeshPhysicalMaterial({
      color: '#ba7c00',
      roughness: 0.24,
      clearcoat: 0.85,
      ior: 1.48,
      envMapIntensity: 0.55,
    });
    const bumpMap = createButtonBumpMap();
    const shadowTex = createSoftShadowTexture();

    // Single molded yellow elastomer push dome with authentic concentric terraced thumb ridges
    // & soft concave center dimple built directly into the Lathe profile (zero floating brown rings!).
    // Wound strictly bottom -> top so vertex normals face outward.
    const domePts: THREE.Vector2[] = [
      new THREE.Vector2(0.84, 0.0),
      new THREE.Vector2(0.83, 0.11),
      new THREE.Vector2(0.79, 0.21),
      new THREE.Vector2(0.73, 0.29),
      new THREE.Vector2(0.66, 0.335),
      // Outer tactile thumb terrace
      new THREE.Vector2(0.60, 0.342),
      new THREE.Vector2(0.56, 0.312),
      new THREE.Vector2(0.52, 0.344),
      new THREE.Vector2(0.45, 0.354),
      // Middle gentle grip terrace
      new THREE.Vector2(0.36, 0.350),
      new THREE.Vector2(0.32, 0.324),
      new THREE.Vector2(0.28, 0.346),
      // Soft concave thumb dimple center
      new THREE.Vector2(0.18, 0.332),
      new THREE.Vector2(0.08, 0.318),
      new THREE.Vector2(0.0, 0.315),
    ];
    const domeGeo = new THREE.LatheGeometry(domePts, 56);
    domeGeo.computeVertexNormals();
    domeGeo.rotateX(Math.PI / 2);
    // Rotate seam away from front camera view
    domeGeo.rotateZ(Math.PI * 0.25);

    const gapRingMat = new THREE.MeshBasicMaterial({ color: '#0c121b' });

    for (let side = 0; side < 2; side++) {
      const bx = side === 0 ? -1.96 : 1.96;
      const by = -1.44;
      const bz = BUTTON_REST_Z;

      // Deep recessed dark socket well protruding cleanly over the deck surface
      const socket = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.00, 0.18, 40), housingMat);
      socket.rotation.x = Math.PI / 2;
      socket.position.set(bx, by, bz - 0.08);
      this.root.add(socket);

      // Crisp dark mechanical clearance collar right between yellow dome & bezel rim
      const gapRing = new THREE.Mesh(new THREE.RingGeometry(0.81, 0.92, 42), gapRingMat);
      gapRing.position.set(bx, by, bz + 0.012);
      this.root.add(gapRing);

      // Soft inner socket ambient occlusion ring (darkens gently on button press)
      const aoMat = new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
      });
      this.pumpWellAoMats.push(aoMat);
      const wellAo = new THREE.Mesh(new THREE.PlaneGeometry(2.08, 2.08), aoMat);
      wellAo.position.set(bx, by, bz + 0.014);
      this.root.add(wellAo);

      // Chamfered outer bezel ring catching studio rim highlight
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.056, 14, 42), bezelRimMat);
      rim.position.set(bx, by, bz + 0.018);
      this.root.add(rim);

      const domeMat = new THREE.MeshPhysicalMaterial({
        color: '#f2a800',
        roughness: 0.21,
        metalness: 0.02,
        ior: 1.48,
        clearcoat: 0.95,
        clearcoatRoughness: 0.10,
        reflectivity: 0.88,
        envMapIntensity: 0.56,
        bumpMap,
        bumpScale: 0.008,
      });
      this.pumpCapMats.push(domeMat);

      const group = new THREE.Group();
      group.userData.pumpSide = side;
      group.position.set(bx, by, bz);

      const cap = new THREE.Mesh(domeGeo, domeMat);
      cap.userData.pumpSide = side;
      group.add(cap);

      this.root.add(group);
      this.pumpButtons.push(group);
    }
  }

  private buildAcrylicWindow(): void {
    const pane = new THREE.Mesh(
      new THREE.PlaneGeometry(CHAMBER.WIDTH, CHAMBER.HEIGHT),
      createAcrylicGlassMaterial()
    );
    pane.position.set(0, CHAMBER_CENTER_Y, CHAMBER.MAX_Z + 0.06);
    this.root.add(pane);
  }

  private spawnShockwave(side: 0 | 1): void {
    const mat = new THREE.MeshBasicMaterial({
      color: '#d8faff',
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.shockGeo, mat);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(NOZZLE_X[side], NOZZLE_Y + 0.16, 0);
    mesh.scale.setScalar(0.65);
    this.root.add(mesh);
    this.shockwaves.push({ mesh, mat, life: 0, maxLife: 0.50, side });
  }

  private getCelebrationMat(colorHex: string): THREE.MeshBasicMaterial {
    const idx = RING_COLORS.indexOf(colorHex as (typeof RING_COLORS)[number]);
    return this.celebrationMats[idx >= 0 ? idx : 1];
  }

  spawnCelebrationBurst(pegIndex: number, colorHex: string, count = 14): void {
    const px = PEG_POSITIONS[pegIndex] ?? 0;
    const py = PEG_BASE_Y + 0.85;
    const mat = this.getCelebrationMat(colorHex);
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sparkleGeo, mat);
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.35;
      const spd = 1.6 + Math.random() * 2.5;
      mesh.position.set(px, py, 0.22);
      this.root.add(mesh);
      this.sparkles.push({
        mesh,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd + 1.4,
        vz: (Math.random() - 0.5) * 1.4,
        life: 0,
        maxLife: 0.65 + Math.random() * 0.35,
        spin: 5 + Math.random() * 4,
      });
    }

    // Mini rising bubble pop right above the peg
    let spawned = 0;
    for (const b of this.bubbles) {
      if (!b.active && spawned < 10) {
        b.active = true;
        b.x = px + (Math.random() - 0.5) * 0.7;
        b.y = py - 0.2;
        b.z = (Math.random() - 0.5) * 0.5;
        b.vx = (Math.random() - 0.5) * 0.8;
        b.vy = 1.8 + Math.random() * 1.8;
        b.r = 0.55 + Math.random() * 0.7;
        spawned++;
      }
    }
  }

  private spawnVictoryConfetti(): void {
    const mat = this.celebrationMats[Math.floor(Math.random() * this.celebrationMats.length)];
    const mesh = new THREE.Mesh(this.confettiGeo, mat);
    mesh.position.set((Math.random() - 0.5) * 7.2, 8.6, 0.4 + (Math.random() - 0.5) * 0.8);
    this.root.add(mesh);
    this.sparkles.push({
      mesh,
      vx: (Math.random() - 0.5) * 1.5,
      vy: -0.9 - Math.random() * 1.2,
      vz: (Math.random() - 0.5) * 0.7,
      life: 0,
      maxLife: 3.4,
      spin: 3 + Math.random() * 4,
    });
  }

  setPumpVisual(side: 0 | 1, pressed: boolean): void {
    const was = this.pumpPress[side] > 0.5;
    this.pumpPress[side] = pressed ? 1 : 0;
    if (pressed && !was) {
      this.recoilY = Math.min(0.08, this.recoilY + 0.055);
      this.spawnShockwave(side);
      if (this.isHeroIdle) {
        this.jetValues[side] = Math.max(this.jetValues[side], 0.95);
      }
    }
  }

  syncState(rings: readonly RingTransform[], jetLeft: number, jetRight: number): void {
    this.jetValues[0] = jetLeft;
    this.jetValues[1] = jetRight;

    for (let i = 0; i < this.ringMeshes.length; i++) {
      const r = rings[i];
      if (!r) continue;
      const mesh = this.ringMeshes[i];
      mesh.position.set(r.x, r.y, r.z);
      mesh.quaternion.set(r.qx, r.qy, r.qz, r.qw);

      // Subtle warm highlight shimmer when ring is physically seated on a peg
      const mat = this.ringMats[i];
      if (r.placedPeg >= 0) {
        mat.emissive.set(RING_COLORS[i]);
        mat.emissiveIntensity = 0.09 + Math.sin(this.time * 3.0 + i) * 0.035;
      } else {
        mat.emissiveIntensity = 0;
      }

      const shadow = this.ringShadows[i];
      const depthScale = Math.max(0.45, Math.min(1.0, 1.0 - r.y / (CHAMBER.HEIGHT * 1.3)));
      shadow.position.set(r.x, 0.028, r.z);
      shadow.scale.set(depthScale, depthScale, 1);
      (shadow.material as THREE.MeshBasicMaterial).opacity = depthScale * 0.45;
    }
  }

  setSway(nx: number, ny: number): void {
    this.targetSwayX = Math.max(-1, Math.min(1, nx));
    this.targetSwayY = Math.max(-1, Math.min(1, ny));
  }

  update(dt: number, aspect: number): void {
    this.time += dt;
    this.recoilY *= Math.exp(-14 * dt);

    // Camera framing (supports macro product QA targets)
    this.camera.aspect = aspect;
    if (this.closeupTarget === 'water') {
      this.camera.position.set(0.35, 3.05, 8.6);
      this.camera.lookAt(0, 2.35, 0);
    } else if (this.closeupTarget === 'rings') {
      this.camera.position.set(-0.25, 2.25, 6.8);
      this.camera.lookAt(0, 1.45, 0);
    } else if (this.closeupTarget === 'casing') {
      this.camera.position.set(5.4, 8.2, 10.6);
      this.camera.lookAt(0, 6.2, 0);
    } else if (this.closeupTarget === 'button') {
      this.camera.position.set(-1.3, -0.35, 6.4);
      this.camera.lookAt(-1.55, -1.45, 1.05);
    } else {
      const toyHeight = 11.85;
      const toyWidth = 8.2;
      const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
      const distV = toyHeight / 2 / Math.tan(fovRad / 2);
      const distH = toyWidth / 2 / (Math.tan(fovRad / 2) * Math.max(0.35, aspect));
      const pad = this.isHeroIdle ? 1.15 : 1.07;
      const dist = Math.max(distV, distH) * pad;
      this.camera.position.set(0, 3.28, dist);
      this.camera.lookAt(0, 2.75, 0);
    }
    this.camera.updateProjectionMatrix();

    // Gentle living idle tilt or subtle tactile pointer parallax
    if (this.isHeroIdle) {
      this.root.rotation.y = Math.sin(this.time * 0.55) * 0.16;
      this.root.rotation.x = Math.sin(this.time * 0.35) * 0.04;
      this.root.position.y = Math.sin(this.time * 1.05) * 0.14 + this.recoilY;
    } else {
      const targetRotY = this.targetSwayX * 0.06;
      const targetRotX = -this.targetSwayY * 0.035;
      this.root.rotation.y += (targetRotY - this.root.rotation.y) * Math.min(1, dt * 6);
      this.root.rotation.x += (targetRotX - this.root.rotation.x) * Math.min(1, dt * 6);
      this.root.position.y = this.recoilY;
    }

    // Gentle living decay on hero menu jets after clicking the 3D domes directly
    if (this.isHeroIdle) {
      const idleFloor = [0.22, 0.14];
      for (let s = 0; s < 2; s++) {
        if (this.jetValues[s] > idleFloor[s]) {
          this.jetValues[s] = Math.max(idleFloor[s], this.jetValues[s] * Math.exp(-2.1 * dt));
        }
      }
    }

    const jL = this.jetValues[0];
    const jR = this.jetValues[1];
    this.causticsMat.uniforms.uTime.value = this.time;
    this.causticsMat.uniforms.uJetLeft.value = jL;
    this.causticsMat.uniforms.uJetRight.value = jR;
    this.waterSurfaceMat.uniforms.uTime.value = this.time;
    this.waterSurfaceMat.uniforms.uJetLeft.value = jL;
    this.waterSurfaceMat.uniforms.uJetRight.value = jR;
    this.jetPlumes[0].uniforms.uTime.value = this.time;
    this.jetPlumes[0].uniforms.uPower.value = jL;
    this.jetPlumes[1].uniforms.uTime.value = this.time;
    this.jetPlumes[1].uniforms.uPower.value = jR;

    // Reactive underwater jet uplight glow
    this.jetLights[0].intensity = jL * 3.8;
    this.jetLights[1].intensity = jR * 3.8;

    // Repeating shockwaves while pump is held strongly
    for (let s = 0; s < 2; s++) {
      this.shockCooldown[s] -= dt;
      if (this.jetValues[s] > 0.35 && this.shockCooldown[s] <= 0) {
        this.shockCooldown[s] = 0.24;
        this.spawnShockwave(s as 0 | 1);
      }
    }

    // Update shockwave rings
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life += dt;
      if (sw.life >= sw.maxLife) {
        this.root.remove(sw.mesh);
        sw.mat.dispose();
        this.shockwaves.splice(i, 1);
        continue;
      }
      const p = sw.life / sw.maxLife;
      sw.mesh.position.y = NOZZLE_Y + 0.16 + p * 3.2;
      sw.mesh.scale.setScalar(0.65 + p * 2.15);
      sw.mat.opacity = (1 - p) * 0.55;
    }

    // Smooth sculpted elastomer dome depression & socket shadow darkening
    for (let side = 0; side < 2; side++) {
      const btn = this.pumpButtons[side];
      const targetZ = BUTTON_REST_Z - this.pumpPress[side] * 0.14;
      btn.position.z += (targetZ - btn.position.z) * Math.min(1, dt * 26);
      this.pumpCapMats[side].emissive.set('#ffb800');
      this.pumpCapMats[side].emissiveIntensity = this.pumpPress[side] * 0.18;
      this.pumpWellAoMats[side].opacity = 0.42 + this.pumpPress[side] * 0.28;
    }

    // Spawn & animate rising oblate-spheroid optical bubbles from nozzles when pumped
    const spawnChance = (side: number) => this.jetValues[side] * 0.90;
    for (let i = 0; i < this.bubbleCount; i++) {
      const b = this.bubbles[i];
      if (!b.active) {
        if (Math.random() < spawnChance(0)) {
          b.active = true;
          b.x = NOZZLE_X[0] + (Math.random() - 0.5) * 0.58;
          b.y = NOZZLE_Y + 0.1;
          b.z = (Math.random() - 0.5) * 0.65;
          b.vx = (Math.random() - 0.5) * 0.45;
          b.vy = 2.6 + Math.random() * 2.4 * (0.4 + jL);
          b.r = 0.45 + Math.random() * 1.05;
        } else if (Math.random() < spawnChance(1)) {
          b.active = true;
          b.x = NOZZLE_X[1] + (Math.random() - 0.5) * 0.58;
          b.y = NOZZLE_Y + 0.1;
          b.z = (Math.random() - 0.5) * 0.65;
          b.vx = (Math.random() - 0.5) * 0.45;
          b.vy = 2.6 + Math.random() * 2.4 * (0.4 + jR);
          b.r = 0.45 + Math.random() * 1.05;
        }
      }

      if (b.active) {
        b.y += b.vy * dt;
        b.x += (b.vx + Math.sin(this.time * 4.2 + b.phase + b.y * 1.4) * 0.45) * dt;
        b.vx *= Math.exp(-2.2 * dt);
        if (b.y > CHAMBER.MAX_Y - 0.36) {
          if (i < 26) {
            b.y = 0.16;
            b.x = (Math.random() - 0.5) * (CHAMBER.WIDTH - 0.5);
            b.vx = 0;
            b.vy = 0.42 + Math.random() * 0.65;
          } else {
            b.active = false;
          }
        }
        this.dummy.position.set(b.x, b.y, b.z);
        // Subtle hydrodynamic oblate squash on rising bubbles
        this.dummy.scale.set(b.r * 1.06, b.r * 0.92, b.r * 1.06);
      } else {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.setScalar(0.001);
      }
      this.dummy.updateMatrix();
      this.bubbleMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.bubbleMesh.instanceMatrix.needsUpdate = true;

    // Ongoing victory celebration confetti stream
    if (this.victoryActive) {
      this.victoryTimer += dt;
      if (this.victoryTimer > 0.08 && this.sparkles.length < 75) {
        this.victoryTimer = 0;
        this.spawnVictoryConfetti();
      }
    }

    // Update sparkles & confetti particles
    for (let i = this.sparkles.length - 1; i >= 0; i--) {
      const s = this.sparkles[i];
      s.life += dt;
      if (s.life >= s.maxLife) {
        this.root.remove(s.mesh);
        this.sparkles.splice(i, 1);
        continue;
      }
      if (s.maxLife < 1.5) {
        s.vy -= 4.2 * dt;
      } else {
        s.vx += Math.sin(this.time * 3.0 + i) * 0.6 * dt;
      }
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y += s.vy * dt;
      s.mesh.position.z += s.vz * dt;
      s.mesh.rotation.x += s.spin * dt;
      s.mesh.rotation.y += s.spin * 1.3 * dt;
      const scale = Math.max(0.01, 1 - s.life / s.maxLife);
      if (s.maxLife < 1.5) s.mesh.scale.setScalar(scale);
    }
  }

  dispose(): void {
    const disposedMats = new Set<THREE.Material>();
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedTex = new Set<THREE.Texture>();

    const disposeMat = (m: THREE.Material) => {
      if (disposedMats.has(m)) return;
      disposedMats.add(m);
      const anyM = m as unknown as Record<string, unknown>;
      for (const k of ['map', 'normalMap', 'roughnessMap', 'bumpMap']) {
        const t = anyM[k];
        if (t instanceof THREE.Texture && !disposedTex.has(t)) {
          disposedTex.add(t);
          t.dispose();
        }
      }
      m.dispose();
    };

    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (obj.geometry && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        const mat = obj.material;
        if (Array.isArray(mat)) mat.forEach(disposeMat);
        else if (mat) disposeMat(mat);
      }
    });

    this.celebrationMats.forEach(disposeMat);
    if (!disposedGeos.has(this.sparkleGeo)) this.sparkleGeo.dispose();
    if (!disposedGeos.has(this.confettiGeo)) this.confettiGeo.dispose();
    if (!disposedGeos.has(this.shockGeo)) this.shockGeo.dispose();
  }
}
