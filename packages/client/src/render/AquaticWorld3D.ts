import * as THREE from 'three';
import { createBubbleMaterial } from './WaterShaders.js';

export type QualityTier = 'high' | 'medium' | 'low';

interface FishState {
  school: number;
  baseX: number;
  baseY: number;
  z: number;
  ampX: number;
  ampY: number;
  speed: number;
  phase: number;
  scale: number;
  offsetX: number;
  offsetY: number;
}

interface DustParticle {
  x: number;
  y: number;
  z: number;
  vy: number;
  drift: number;
  phase: number;
  scale: number;
}

interface BgBubble {
  x: number;
  y: number;
  z: number;
  vy: number;
  phase: number;
  scale: number;
}

/**
 * WATERFUL — "The Little Underwater Arcade"
 * Client-side layered procedural miniature underwater world behind the handheld toys:
 * - Sunlit turquoise-to-abyssal depth gradient + overhead shimmering canopy
 * - Distant misty layered reef silhouettes for true multi-plane parallax
 * - Continuous sculpted 3D rippled sandy seabed with crisp Voronoi cellular caustics
 * - Soft drifting volumetric god-ray light shafts
 * - Organic curved branching coral (TubeGeometry splines) & swaying seagrass wings
 * - Smooth sculpted 3D tropical fish schools with directional underwater shading
 * - Optical Fresnel rising outer bubbles & sunlit floating plankton motes
 *
 * Purely cosmetic — generates zero multiplayer network traffic.
 */
export class AquaticWorld3D {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;

  private backdropMat: THREE.ShaderMaterial;
  private seabedMat: THREE.ShaderMaterial;
  private rayMats: THREE.ShaderMaterial[] = [];
  private coralMaterials: THREE.ShaderMaterial[] = [];
  private fishMeshes: THREE.Mesh[] = [];
  private fishStates: FishState[] = [];
  private fishMaterials: THREE.ShaderMaterial[] = [];
  private plantMaterials: THREE.ShaderMaterial[] = [];
  private dustMesh: THREE.InstancedMesh;
  private dustData: DustParticle[] = [];
  private bubbleMesh: THREE.InstancedMesh;
  private bubbleData: BgBubble[] = [];
  private dummy = new THREE.Object3D();

  private time = 0;
  private swayX = 0;
  private swayY = 0;
  private reducedMotion = false;
  private tier: QualityTier;

  constructor(tier: QualityTier = 'high', reducedMotion = false) {
    this.tier = tier;
    this.reducedMotion = reducedMotion;

    this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 90);
    this.camera.position.set(0, 0.25, 12);
    this.camera.lookAt(0, -0.2, -7);

    // 1. Atmospheric ocean gradient backdrop with sparkling surface sheen
    this.backdropMat = this.createBackdropMaterial();
    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(68, 38), this.backdropMat);
    backdrop.position.set(0, 0.5, -22);
    this.scene.add(backdrop);

    // 2. Layered misty distant reef ridge silhouette for parallax depth
    this.buildDistantReefSilhouette();

    // 3. Drifting volumetric sunlight shafts behind the toys
    this.buildSunRayShafts();

    // 4. Continuous sculpted 3D rippled sandy seabed with crisp Voronoi caustics
    this.seabedMat = this.createSeabedMaterial();
    this.buildSculptedSeabed();

    // 5. Organic curved branching coral reefs & swaying seagrass in the outer corners
    this.buildCoralReefWings();
    this.buildAquaticFlora();

    // 6. Sculpted 3D tropical fish schools swimming smoothly in the distance
    this.buildFishSchools();

    // 7. Layered depth particles (floating sunlit plankton / dust motes)
    const dustCount = tier === 'low' ? 38 : tier === 'medium' ? 72 : 115;
    const dustGeo = new THREE.SphereGeometry(0.04, 6, 5);
    const dustMat = new THREE.MeshBasicMaterial({
      color: '#dcfbff',
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.dustMesh = new THREE.InstancedMesh(dustGeo, dustMat, dustCount);
    this.dustMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < dustCount; i++) {
      this.dustData.push({
        x: (Math.random() - 0.5) * 34,
        y: (Math.random() - 0.5) * 18,
        z: -2 - Math.random() * 14,
        vy: 0.06 + Math.random() * 0.18,
        drift: 0.16 + Math.random() * 0.32,
        phase: Math.random() * Math.PI * 2,
        scale: 0.4 + Math.random() * 1.15,
      });
    }
    this.scene.add(this.dustMesh);

    // 8. Optical Fresnel rising outer micro-bubble trails
    const bgBubbleCount = tier === 'low' ? 18 : tier === 'medium' ? 34 : 52;
    const bGeo = new THREE.SphereGeometry(0.095, 10, 8);
    const bMat = createBubbleMaterial('#ddfaff', 0.62);
    this.bubbleMesh = new THREE.InstancedMesh(bGeo, bMat, bgBubbleCount);
    this.bubbleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < bgBubbleCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      this.bubbleData.push({
        x: side * (6.8 + Math.random() * 7.4),
        y: -9 + Math.random() * 19,
        z: -5.5 - Math.random() * 8.5,
        vy: 0.48 + Math.random() * 0.85,
        phase: Math.random() * Math.PI * 2,
        scale: 0.38 + Math.random() * 1.05,
      });
    }
    this.scene.add(this.bubbleMesh);
  }

  private createBackdropMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uEnergy: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        varying vec2 vUv;
        uniform float uTime;
        uniform float uEnergy;

        void main() {
          vec2 uv = vUv;

          vec3 abyss = vec3(0.012, 0.098, 0.175);
          vec3 mid = vec3(0.028, 0.270, 0.395);
          vec3 upper = vec3(0.095, 0.565, 0.695);
          vec3 sunTint = vec3(0.58, 0.94, 0.98);

          vec3 col = mix(abyss, mid, smoothstep(0.05, 0.50, uv.y));
          col = mix(col, upper, smoothstep(0.46, 0.97, uv.y));

          // Soft sunlit surface canopy overhead
          float topPool = exp(-pow((uv.x - 0.5) * 1.85, 2.0)) * smoothstep(0.36, 1.0, uv.y);
          col += sunTint * topPool * (0.31 + uEnergy * 0.06);

          // Delicate rippling overhead surface glint band
          float rip = sin(uv.x * 26.0 + uTime * 0.68) * sin(uv.x * 13.0 - uTime * 0.42);
          float surfLine = smoothstep(0.84, 1.0, uv.y) * (0.5 + 0.5 * rip);
          col += vec3(0.76, 0.98, 1.0) * surfLine * 0.18;

          // Atmospheric turquoise scattering right behind foreground toys
          float centerMist = exp(-pow((uv.x - 0.5) * 2.1, 2.0)) * exp(-pow((uv.y - 0.46) * 2.6, 2.0));
          col += vec3(0.09, 0.37, 0.46) * centerMist * 0.19;

          // Subtle diagonal ambient rays embedded in far backdrop
          float rayA = pow(0.5 + 0.5 * sin(uv.x * 11.0 + uv.y * 4.2 - uTime * 0.18), 5.0);
          float rayB = pow(0.5 + 0.5 * sin(uv.x * 18.0 + uv.y * 4.8 + uTime * 0.13 + 1.4), 6.0);
          float rayMask = smoothstep(0.22, 0.98, uv.y) * smoothstep(0.0, 0.22, uv.x) * smoothstep(1.0, 0.78, uv.x);
          col += vec3(0.62, 0.95, 0.98) * (rayA * 0.6 + rayB * 0.4) * rayMask * (0.11 + uEnergy * 0.03);

          // Gentle natural lens falloff
          float d = distance(uv, vec2(0.5, 0.52));
          col *= 1.0 - smoothstep(0.42, 0.94, d) * 0.24;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
  }

  private buildDistantReefSilhouette(): void {
    const segs = 40;
    const shape = new THREE.Shape();
    shape.moveTo(-34, -10);
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const x = -34 + t * 68;
      // Low saddle in the middle behind the toys, soft organic reef ridges on wings
      const wings = Math.min(1, Math.abs(x) / 14);
      const y =
        -4.8 +
        wings * wings * 2.8 +
        Math.sin(x * 0.31 + 0.4) * 0.75 +
        Math.sin(x * 0.78 - 1.2) * 0.32;
      shape.lineTo(x, y);
    }
    shape.lineTo(34, -10);
    shape.closePath();

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying float vY;
        void main() {
          vY = position.y;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        varying float vY;
        void main() {
          float h = clamp((vY + 6.0) / 5.2, 0.0, 1.0);
          vec3 base = vec3(0.018, 0.145, 0.235);
          vec3 rim = vec3(0.065, 0.325, 0.425);
          gl_FragColor = vec4(mix(base, rim, h), mix(0.68, 0.34, h));
        }
      `,
    });
    this.coralMaterials.push(mat);

    const ridge = new THREE.Mesh(new THREE.ShapeGeometry(shape), mat);
    ridge.position.set(0, -0.5, -18.5);
    this.scene.add(ridge);
  }

  private buildSunRayShafts(): void {
    const specs = [
      { x: -7.8, y: 6.2, z: -13.5, w: 4.9, h: 21, rot: -0.22, phase: 0.2, op: 0.095 },
      { x: -1.8, y: 6.8, z: -14.2, w: 6.4, h: 22, rot: -0.17, phase: 1.4, op: 0.115 },
      { x: 3.6, y: 6.6, z: -13.8, w: 5.4, h: 21, rot: -0.20, phase: 2.8, op: 0.10 },
      { x: 9.0, y: 6.0, z: -14.6, w: 4.3, h: 19, rot: -0.25, phase: 4.1, op: 0.085 },
    ];
    for (const s of specs) {
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uPhase: { value: s.phase },
          uBaseOpacity: { value: s.op },
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          precision mediump float;
          varying vec2 vUv;
          uniform float uTime;
          uniform float uPhase;
          uniform float uBaseOpacity;
          void main() {
            float across = pow(max(0.0, sin(vUv.x * 3.14159265)), 2.2);
            float vert = smoothstep(0.0, 0.72, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
            float pulse = 0.76 + 0.24 * sin(uTime * 0.45 + uPhase);
            float alpha = across * vert * uBaseOpacity * pulse;
            gl_FragColor = vec4(vec3(0.68, 0.96, 1.0), alpha);
          }
        `,
      });
      this.rayMats.push(mat);
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), mat);
      plane.position.set(s.x, s.y - 3.6, s.z);
      plane.rotation.z = s.rot;
      this.scene.add(plane);
    }
  }

  private createSeabedMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying float vDepth;
        varying float vElev;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vDepth = -mv.z;
          vElev = position.z;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        varying vec2 vUv;
        varying float vDepth;
        varying float vElev;
        uniform float uTime;

        vec2 hash22(vec2 p) {
          p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
          return fract(sin(p) * 43758.5453);
        }

        float causticCell(vec2 p, float t) {
          vec2 n = floor(p);
          vec2 f = fract(p);
          float md = 8.0;
          float md2 = 8.0;
          for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
              vec2 g = vec2(float(i), float(j));
              vec2 o = 0.5 + 0.42 * sin(t + 6.2831 * hash22(n + g));
              vec2 r = g + o - f;
              float d = dot(r, r);
              if (d < md) { md2 = md; md = d; }
              else if (d < md2) { md2 = d; }
            }
          }
          return pow(clamp(1.0 - (sqrt(md2) - sqrt(md)) * 2.2, 0.0, 1.0), 3.1);
        }

        void main() {
          vec3 sandLow = vec3(0.048, 0.210, 0.280);
          vec3 sandHigh = vec3(0.155, 0.435, 0.500);
          vec3 haze = vec3(0.020, 0.145, 0.245);

          float ripple = 0.5 + 0.5 * sin(vUv.x * 48.0 + sin(vUv.y * 16.0) * 1.6);
          float h = clamp(vElev * 0.5 + 0.5, 0.0, 1.0);
          vec3 col = mix(sandLow, sandHigh, h * 0.62 + ripple * 0.38);

          // Crisp animated Voronoi sunlight caustics dancing across the sand
          vec2 p = vUv * vec2(15.0, 7.5) + vec2(uTime * 0.05, 0.0);
          float c1 = causticCell(p, uTime * 0.72);
          float c2 = causticCell(p * 1.65 + vec2(2.3, -1.1), uTime * 0.55 + 1.5);
          float caustics = c1 * 0.65 + c2 * 0.35;
          col += vec3(0.32, 0.80, 0.88) * caustics * 0.30 * smoothstep(26.5, 9.5, vDepth);

          // Soft ambient sand sparkle glint
          float sp = pow(max(0.0, sin(vUv.x * 160.0 + uTime * 0.3) * cos(vUv.y * 90.0 - uTime * 0.25)), 22.0);
          col += vec3(0.65, 0.95, 1.0) * sp * 0.10 * smoothstep(20.0, 9.0, vDepth);

          // Smooth distance fog into deep cove backdrop
          float fog = smoothstep(10.5, 29.0, vDepth);
          col = mix(col, haze, fog);

          float edge = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
          col *= 0.80 + 0.20 * edge;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
  }

  private buildSculptedSeabed(): void {
    const segsX = this.tier === 'low' ? 24 : 40;
    const segsY = this.tier === 'low' ? 12 : 18;
    const geo = new THREE.PlaneGeometry(64, 28, segsX, segsY);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const wings = Math.min(1, Math.abs(x) / 14);
      const z =
        Math.sin(x * 0.26 + 0.5) * 0.42 +
        Math.cos(y * 0.35 - 0.8) * 0.28 +
        wings * wings * 1.38 +
        Math.sin(x * 0.85 + y * 0.4) * 0.14;
      pos.setZ(i, z);
    }
    geo.computeVertexNormals();
    const seabed = new THREE.Mesh(geo, this.seabedMat);
    seabed.rotation.x = -Math.PI / 2 + 0.14;
    seabed.position.set(0, -6.2, -10.5);
    this.scene.add(seabed);
  }

  private createCoralShader(baseHex: string, tipHex: string, opacity: number): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uBase: { value: new THREE.Color(baseHex) },
        uTip: { value: new THREE.Color(tipHex) },
        uFogColor: { value: new THREE.Color('#062a3e') },
        uOpacity: { value: opacity },
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormalWorld;
        varying float vDepth;
        varying float vUvX;
        void main() {
          vUvX = uv.x;
          vNormalWorld = normalize(mat3(modelMatrix) * normal);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vDepth = -mv.z;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        varying vec3 vNormalWorld;
        varying float vDepth;
        varying float vUvX;
        uniform vec3 uBase;
        uniform vec3 uTip;
        uniform vec3 uFogColor;
        uniform float uOpacity;
        void main() {
          vec3 N = normalize(vNormalWorld);
          float topLight = clamp(N.y * 0.55 + 0.45, 0.0, 1.0);
          vec3 col = mix(uBase, uTip, clamp(vUvX * 0.68 + topLight * 0.35, 0.0, 1.0));
          col *= 0.62 + topLight * 0.58;
          float fog = smoothstep(14.0, 31.0, vDepth);
          col = mix(col, uFogColor, fog * 0.68);
          gl_FragColor = vec4(col, uOpacity);
        }
      `,
    });
  }

  private createTaperedBranch(
    points: THREE.Vector3[],
    radiusBase: number,
    radiusTip: number,
    radialSegs = 8,
    tubularSegs = 14
  ): THREE.BufferGeometry {
    const curve = new THREE.CatmullRomCurve3(points);
    const geo = new THREE.TubeGeometry(curve, tubularSegs, radiusBase, radialSegs, false);
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const t = uv.getX(i);
      const center = curve.getPointAt(Math.max(0, Math.min(1, t)));
      const scale = THREE.MathUtils.lerp(1.0, radiusTip / radiusBase, Math.pow(t, 0.85));
      const px = center.x + (pos.getX(i) - center.x) * scale;
      const py = center.y + (pos.getY(i) - center.y) * scale;
      const pz = center.z + (pos.getZ(i) - center.z) * scale;
      pos.setXYZ(i, px, py, pz);
    }
    geo.computeVertexNormals();
    return geo;
  }

  private buildCoralReefWings(): void {
    const rockMat = this.createCoralShader('#0c3e54', '#1b6478', 0.82);
    const coralTeal = this.createCoralShader('#0f596b', '#3699a3', 0.74);
    const coralWarm = this.createCoralShader('#1c5568', '#528d96', 0.64);
    this.coralMaterials.push(rockMat, coralTeal, coralWarm);

    const addCluster = (baseX: number, baseY: number, baseZ: number, side: number, scale = 1.0) => {
      const group = new THREE.Group();
      group.position.set(baseX, baseY, baseZ);
      group.scale.setScalar(scale);

      // Organic weathered reef outcrop rock
      const rockGeo = new THREE.IcosahedronGeometry(1.45, 2);
      const rPos = rockGeo.attributes.position;
      for (let i = 0; i < rPos.count; i++) {
        const vx = rPos.getX(i);
        const vy = rPos.getY(i);
        const vz = rPos.getZ(i);
        const disp = 1.0 + Math.sin(vx * 2.4 + vy * 1.9) * 0.14 + Math.cos(vz * 2.7) * 0.10;
        rPos.setXYZ(i, vx * 1.5 * disp, vy * 0.68 * disp, vz * 0.9 * disp);
      }
      rockGeo.computeVertexNormals();
      group.add(new THREE.Mesh(rockGeo, rockMat));

      // Curved staghorn coral branches using CatmullRom spline tubes
      const branches: Array<{ pts: [number, number, number][]; r0: number; r1: number; m: THREE.ShaderMaterial }> = [
        {
          pts: [
            [-0.45, 0.2, 0.1],
            [-0.78, 1.05, 0.18],
            [-0.96 * side, 1.95, 0.05],
          ],
          r0: 0.18,
          r1: 0.06,
          m: coralTeal,
        },
        {
          pts: [
            [-0.66, 0.85, 0.14],
            [-0.32, 1.48, 0.22],
            [-0.18, 2.02, 0.12],
          ],
          r0: 0.12,
          r1: 0.045,
          m: coralWarm,
        },
        {
          pts: [
            [0.05, 0.25, 0.06],
            [0.18 * side, 1.25, -0.05],
            [0.42 * side, 2.45, 0.08],
          ],
          r0: 0.20,
          r1: 0.065,
          m: coralTeal,
        },
        {
          pts: [
            [0.14, 1.05, 0.02],
            [0.58 * side, 1.42, 0.18],
            [0.86 * side, 1.92, 0.22],
          ],
          r0: 0.11,
          r1: 0.04,
          m: coralWarm,
        },
        {
          pts: [
            [0.55, 0.2, 0.14],
            [0.92 * side, 0.85, 0.24],
            [1.18 * side, 1.52, 0.10],
          ],
          r0: 0.14,
          r1: 0.048,
          m: coralTeal,
        },
      ];

      for (const b of branches) {
        const pts = b.pts.map(([x, y, z]) => new THREE.Vector3(x, y, z));
        group.add(new THREE.Mesh(this.createTaperedBranch(pts, b.r0, b.r1), b.m));
      }

      this.scene.add(group);
    };

    addCluster(-11.4, -5.85, -12.6, 1, 1.0);
    addCluster(11.6, -5.75, -12.8, -1, 1.0);
    addCluster(-14.8, -5.3, -15.6, 1, 1.15);
    addCluster(15.0, -5.2, -16.0, -1, 1.15);
  }

  private buildAquaticFlora(): void {
    const count = this.tier === 'low' ? 6 : 14;
    const baseColors = ['#0f6770', '#137c80', '#1c8f83', '#1d6e7b'];

    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const idx = Math.floor(i / 2);
      const height = 2.6 + (idx % 3) * 1.1 + Math.random() * 0.7;
      const width = 0.24 + Math.random() * 0.14;

      const geo = new THREE.PlaneGeometry(width, height, 1, 10);
      geo.translate(0, height / 2, 0);
      const pos = geo.attributes.position;
      for (let v = 0; v < pos.count; v++) {
        const y = pos.getY(v);
        const hNorm = Math.max(0, Math.min(1, y / height));
        const taper = 1.0 - Math.pow(hNorm, 1.45) * 0.88;
        pos.setX(v, pos.getX(v) * taper);
      }
      geo.computeVertexNormals();

      const phase = Math.random() * Math.PI * 2;
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0 },
          uPhase: { value: phase },
          uColor: { value: new THREE.Color(baseColors[i % baseColors.length]) },
          uHeight: { value: height },
        },
        vertexShader: /* glsl */ `
          varying float vH;
          uniform float uTime;
          uniform float uPhase;
          uniform float uHeight;
          void main() {
            vH = clamp(position.y / uHeight, 0.0, 1.0);
            vec3 p = position;
            float bend = vH * vH;
            p.x += sin(uTime * 0.82 + uPhase + vH * 2.1) * 0.36 * bend;
            p.z += cos(uTime * 0.58 + uPhase) * 0.10 * bend;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          precision mediump float;
          varying float vH;
          uniform vec3 uColor;
          void main() {
            vec3 col = mix(uColor * 0.56, uColor * 1.45 + vec3(0.06, 0.19, 0.21), vH);
            float alpha = mix(0.68, 0.24, vH);
            gl_FragColor = vec4(col, alpha);
          }
        `,
      });
      this.plantMaterials.push(mat);

      const blade = new THREE.Mesh(geo, mat);
      blade.position.set(
        side * (7.8 + idx * 0.92 + (Math.random() - 0.5) * 0.5),
        -6.3 + (idx % 2) * 0.22,
        -9.0 - (idx % 3) * 1.5
      );
      blade.rotation.z = side * (0.06 + (idx % 3) * 0.055);
      blade.rotation.y = (Math.random() - 0.5) * 0.55;
      this.scene.add(blade);
    }
  }

  /**
   * Smooth sculpted 3D streamlined tropical fish geometry:
   * - 11 lengthwise cross-sections x 10 radial segments forming a curved elliptic body
   * - Swept forked caudal tail fin + dorsal, ventral & subtle pectoral fins
   */
  private createFishGeometry(): THREE.BufferGeometry {
    const positions: number[] = [];
    const addTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
      positions.push(...a, ...b, ...c);
    };

    const slices = 10;
    const radial = 10;
    const ringAt = (t: number, j: number): [number, number, number] => {
      const x = THREE.MathUtils.lerp(0.46, -0.34, t);
      // Smooth streamlined teardrop profile tapering cleanly to nose & peduncle
      const profileH = Math.sin(Math.pow(t, 0.72) * Math.PI) * 0.195 + (1 - t) * 0.015;
      const profileW = Math.sin(Math.pow(t, 0.72) * Math.PI) * 0.095 + (1 - t) * 0.008;
      const a = (j / radial) * Math.PI * 2;
      const y = Math.cos(a) * profileH;
      const z = Math.sin(a) * profileW;
      return [x, y, z];
    };

    for (let i = 0; i < slices; i++) {
      const t0 = i / slices;
      const t1 = (i + 1) / slices;
      for (let j = 0; j < radial; j++) {
        const j1 = (j + 1) % radial;
        const p00 = ringAt(t0, j);
        const p01 = ringAt(t0, j1);
        const p10 = ringAt(t1, j);
        const p11 = ringAt(t1, j1);
        addTri(p00, p10, p11);
        addTri(p00, p11, p01);
      }
    }

    // Smooth curved forked caudal tail fin
    const tailBase: [number, number, number] = [-0.33, 0.0, 0.0];
    addTri(tailBase, [-0.56, 0.19, 0.0], [-0.48, 0.05, 0.0]);
    addTri(tailBase, [-0.48, 0.05, 0.0], [-0.48, -0.05, 0.0]);
    addTri(tailBase, [-0.48, -0.05, 0.0], [-0.56, -0.19, 0.0]);
    addTri([-0.56, 0.19, 0.0], [-0.72, 0.27, 0.0], [-0.48, 0.05, 0.0]);
    addTri([-0.56, -0.19, 0.0], [-0.48, -0.05, 0.0], [-0.72, -0.27, 0.0]);

    // Flowing dorsal fin
    addTri([0.16, 0.17, 0.0], [0.02, 0.34, 0.0], [-0.14, 0.15, 0.0]);
    addTri([0.02, 0.34, 0.0], [-0.18, 0.27, 0.0], [-0.14, 0.15, 0.0]);
    // Soft ventral fin
    addTri([0.02, -0.16, 0.0], [-0.12, -0.28, 0.0], [-0.22, -0.10, 0.0]);
    // Tiny angled pectoral fins for natural silhouette
    addTri([0.14, -0.03, 0.08], [0.0, -0.09, 0.19], [-0.04, 0.02, 0.08]);
    addTri([0.14, -0.03, -0.08], [-0.04, 0.02, -0.08], [0.0, -0.09, -0.19]);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.computeVertexNormals();
    return geo;
  }

  private buildFishSchools(): void {
    const fishGeo = this.createFishGeometry();
    const total = this.tier === 'low' ? 5 : this.tier === 'medium' ? 8 : 11;

    const palettes = [
      { body: '#ff9668', tail: '#ffd278', opacity: 0.66 },
      { body: '#72e2f6', tail: '#d0f9ff', opacity: 0.48 },
    ];

    for (let i = 0; i < total; i++) {
      const school = i < Math.ceil(total * 0.48) ? 0 : 1;
      const pal = palettes[school];
      const phase = Math.random() * Math.PI * 2;
      const swimSpeed = 5.0 + Math.random() * 2.2;

      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0 },
          uPhase: { value: phase },
          uSpeed: { value: swimSpeed },
          uBodyColor: { value: new THREE.Color(pal.body) },
          uTailColor: { value: new THREE.Color(pal.tail) },
          uOpacity: { value: pal.opacity },
        },
        vertexShader: /* glsl */ `
          varying float vTail;
          varying float vBodyY;
          varying vec3 vNorm;
          uniform float uTime;
          uniform float uPhase;
          uniform float uSpeed;
          void main() {
            vTail = clamp((0.20 - position.x) / 0.92, 0.0, 1.0);
            vBodyY = position.y;
            vNorm = normalize(normalMatrix * normal);
            vec3 p = position;
            float wag = sin(uTime * uSpeed + uPhase - position.x * 4.8);
            p.z += wag * vTail * vTail * 0.14;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          precision mediump float;
          varying float vTail;
          varying float vBodyY;
          varying vec3 vNorm;
          uniform vec3 uBodyColor;
          uniform vec3 uTailColor;
          uniform float uOpacity;
          void main() {
            float topLight = clamp(vNorm.y * 0.5 + 0.5, 0.0, 1.0);
            vec3 col = mix(uBodyColor, uTailColor, vTail);
            // Gentle top-down sunlight & soft iridescent belly shading
            col *= 0.68 + topLight * 0.52;
            col += vec3(0.18, 0.36, 0.44) * smoothstep(0.0, -0.14, vBodyY) * 0.32;
            // Atmospheric turquoise water blending
            col = mix(col, vec3(0.14, 0.56, 0.68), 0.16);
            float alpha = uOpacity * (1.0 - vTail * 0.22);
            gl_FragColor = vec4(col, alpha);
          }
        `,
      });
      this.fishMaterials.push(mat);

      const mesh = new THREE.Mesh(fishGeo, mat);
      this.scene.add(mesh);
      this.fishMeshes.push(mesh);

      const inSchoolIdx = school === 0 ? i : i - Math.ceil(total * 0.48);
      this.fishStates.push({
        school,
        baseX: school === 0 ? -1.0 : 1.4,
        baseY: school === 0 ? 1.9 : -1.2,
        z: -8.0 - school * 3.0 - Math.random() * 2.4,
        ampX: school === 0 ? 10.6 : 11.4,
        ampY: school === 0 ? 2.0 : 1.75,
        speed: (school === 0 ? 0.12 : -0.105) * (0.9 + Math.random() * 0.18),
        phase: school === 0 ? 0.3 : 2.9,
        scale: (school === 0 ? 0.58 : 0.44) + Math.random() * 0.16,
        offsetX: (inSchoolIdx - 1.5) * 1.05 + (Math.random() - 0.5) * 0.35,
        offsetY: (Math.random() - 0.5) * 0.9,
      });
    }
  }

  setSway(nx: number, ny: number): void {
    this.swayX = Math.max(-1, Math.min(1, nx));
    this.swayY = Math.max(-1, Math.min(1, ny));
  }

  update(dt: number, aspect: number, jetEnergy = 0): void {
    const motionScale = this.reducedMotion ? 0.25 : 1.0;
    this.time += dt * motionScale;

    this.camera.aspect = aspect;
    this.camera.position.x += (this.swayX * 0.72 - this.camera.position.x) * Math.min(1, dt * 3.0);
    this.camera.position.y += (0.25 - this.swayY * 0.36 - this.camera.position.y) * Math.min(1, dt * 3.0);
    this.camera.lookAt(0, -0.2, -7);
    this.camera.updateProjectionMatrix();

    this.backdropMat.uniforms.uTime.value = this.time;
    this.backdropMat.uniforms.uEnergy.value = Math.min(1, jetEnergy);
    this.seabedMat.uniforms.uTime.value = this.time;
    for (const r of this.rayMats) r.uniforms.uTime.value = this.time;
    for (const mat of this.plantMaterials) mat.uniforms.uTime.value = this.time;

    for (let i = 0; i < this.fishMeshes.length; i++) {
      const mesh = this.fishMeshes[i];
      const f = this.fishStates[i];
      const t = this.time * f.speed + f.phase;
      const tNext = t + (f.speed >= 0 ? 0.04 : -0.04);

      const x = f.baseX + Math.sin(t) * f.ampX + f.offsetX;
      const y = f.baseY + Math.sin(t * 2.0 + f.phase) * f.ampY + f.offsetY;
      const xNext = f.baseX + Math.sin(tNext) * f.ampX + f.offsetX;
      const yNext = f.baseY + Math.sin(tNext * 2.0 + f.phase) * f.ampY + f.offsetY;

      mesh.position.set(x, y, f.z);
      mesh.scale.setScalar(f.scale);

      const dx = xNext - x;
      const dy = yNext - y;
      if (dx >= 0) {
        mesh.rotation.y = 0;
        mesh.rotation.z = Math.atan2(dy, Math.max(0.01, dx)) * 0.45;
      } else {
        mesh.rotation.y = Math.PI;
        mesh.rotation.z = Math.atan2(dy, Math.max(0.01, -dx)) * 0.45;
      }
      this.fishMaterials[i].uniforms.uTime.value = this.time;
    }

    for (let i = 0; i < this.dustData.length; i++) {
      const p = this.dustData[i];
      p.y += p.vy * dt * motionScale;
      if (p.y > 9.5) p.y = -8.5;
      const px = p.x + Math.sin(this.time * 0.5 + p.phase) * p.drift;
      this.dummy.position.set(px, p.y, p.z);
      this.dummy.scale.setScalar(p.scale);
      this.dummy.updateMatrix();
      this.dustMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.bubbleData.length; i++) {
      const b = this.bubbleData[i];
      b.y += (b.vy + jetEnergy * 0.3) * dt * motionScale;
      if (b.y > 10) b.y = -9;
      const bx = b.x + Math.sin(this.time * 1.3 + b.phase + b.y * 0.42) * 0.34;
      this.dummy.position.set(bx, b.y, b.z);
      this.dummy.scale.set(b.scale * 1.05, b.scale * 0.94, b.scale * 1.05);
      this.dummy.updateMatrix();
      this.bubbleMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.bubbleMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (obj.geometry && !geos.has(obj.geometry)) {
          geos.add(obj.geometry);
          obj.geometry.dispose();
        }
        const m = obj.material;
        if (Array.isArray(m)) m.forEach((x) => mats.add(x));
        else if (m) mats.add(m);
      }
    });
    mats.forEach((m) => m.dispose());
    this.rayMats.forEach((m) => m.dispose());
    this.coralMaterials.forEach((m) => m.dispose());
    this.plantMaterials.forEach((m) => m.dispose());
    this.fishMaterials.forEach((m) => m.dispose());
  }
}
