import * as THREE from 'three';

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
 * Client-side layered miniature underwater world behind the handheld toys:
 * - Sunlit turquoise-to-abyssal depth gradient + overhead water surface shimmer
 * - Continuous sculpted 3D rippled sandy seabed with animated caustic projection
 *   (no artificial dark oval silhouettes!)
 * - Soft drifting volumetric god-ray light shafts
 * - Distant coral reef formations & swaying seagrass tucked gently into outer wings
 * - Subtle animated tropical fish schools & depth-layered light motes/bubbles
 *
 * Purely cosmetic — generates zero multiplayer network traffic.
 */
export class AquaticWorld3D {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;

  private backdropMat: THREE.ShaderMaterial;
  private seabedMat: THREE.ShaderMaterial;
  private rayMats: THREE.ShaderMaterial[] = [];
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
    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(66, 36), this.backdropMat);
    backdrop.position.set(0, 0.5, -21);
    this.scene.add(backdrop);

    // 2. Drifting volumetric sunlight shafts behind the toys
    this.buildSunRayShafts();

    // 3. Continuous sculpted 3D rippled sandy seabed with animated caustics
    this.seabedMat = this.createSeabedMaterial();
    this.buildSculptedSeabed();

    // 4. Layered distant coral reefs & swaying seagrass in the outer corners
    this.buildCoralReefWings();
    this.buildAquaticFlora();

    // 5. Restrained tropical fish schools swimming smoothly in the distance
    this.buildFishSchools();

    // 6. Layered depth particles (floating sunlit plankton / dust motes)
    const dustCount = tier === 'low' ? 36 : tier === 'medium' ? 68 : 110;
    const dustGeo = new THREE.SphereGeometry(0.042, 6, 5);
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
        scale: 0.4 + Math.random() * 1.1,
      });
    }
    this.scene.add(this.dustMesh);

    // 7. Gentle rising outer micro-bubble trails
    const bgBubbleCount = tier === 'low' ? 18 : tier === 'medium' ? 34 : 52;
    const bGeo = new THREE.SphereGeometry(0.088, 8, 7);
    const bMat = new THREE.MeshBasicMaterial({
      color: '#e0fbff',
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.bubbleMesh = new THREE.InstancedMesh(bGeo, bMat, bgBubbleCount);
    this.bubbleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < bgBubbleCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      this.bubbleData.push({
        x: side * (6.8 + Math.random() * 7.2),
        y: -9 + Math.random() * 19,
        z: -5.5 - Math.random() * 8.5,
        vy: 0.48 + Math.random() * 0.85,
        phase: Math.random() * Math.PI * 2,
        scale: 0.35 + Math.random() * 1.05,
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

          // Cinematic clear-turquoise underwater cove palette
          vec3 abyss = vec3(0.015, 0.115, 0.195);
          vec3 mid = vec3(0.032, 0.285, 0.405);
          vec3 upper = vec3(0.105, 0.56, 0.69);
          vec3 sunTint = vec3(0.58, 0.94, 0.97);

          vec3 col = mix(abyss, mid, smoothstep(0.06, 0.50, uv.y));
          col = mix(col, upper, smoothstep(0.46, 0.97, uv.y));

          // Soft sunlit surface canopy overhead
          float topPool = exp(-pow((uv.x - 0.5) * 1.9, 2.0)) * smoothstep(0.38, 1.0, uv.y);
          col += sunTint * topPool * (0.30 + uEnergy * 0.06);

          // Delicate rippling overhead surface glint band
          float rip = sin(uv.x * 26.0 + uTime * 0.7) * sin(uv.x * 13.0 - uTime * 0.45);
          float surfLine = smoothstep(0.84, 1.0, uv.y) * (0.5 + 0.5 * rip);
          col += vec3(0.76, 0.98, 1.0) * surfLine * 0.18;

          // Distant soft turquoise atmospheric scatter behind foreground toys
          float centerMist = exp(-pow((uv.x - 0.5) * 2.2, 2.0)) * exp(-pow((uv.y - 0.46) * 2.8, 2.0));
          col += vec3(0.09, 0.36, 0.44) * centerMist * 0.18;

          // Subtle diagonal ambient rays embedded in far backdrop
          float rayA = pow(0.5 + 0.5 * sin(uv.x * 11.0 + uv.y * 4.2 - uTime * 0.18), 5.0);
          float rayB = pow(0.5 + 0.5 * sin(uv.x * 18.0 + uv.y * 4.8 + uTime * 0.13 + 1.4), 6.0);
          float rayMask = smoothstep(0.22, 0.98, uv.y) * smoothstep(0.0, 0.22, uv.x) * smoothstep(1.0, 0.78, uv.x);
          col += vec3(0.62, 0.95, 0.98) * (rayA * 0.6 + rayB * 0.4) * rayMask * (0.11 + uEnergy * 0.03);

          // Gentle natural lens falloff
          float d = distance(uv, vec2(0.5, 0.52));
          col *= 1.0 - smoothstep(0.42, 0.92, d) * 0.26;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
  }

  private buildSunRayShafts(): void {
    const specs = [
      { x: -7.5, y: 6.2, z: -13.5, w: 4.8, h: 20, rot: -0.22, phase: 0.2, op: 0.09 },
      { x: -1.8, y: 6.8, z: -14.2, w: 6.2, h: 22, rot: -0.17, phase: 1.4, op: 0.11 },
      { x: 3.6, y: 6.6, z: -13.8, w: 5.2, h: 21, rot: -0.20, phase: 2.8, op: 0.095 },
      { x: 8.8, y: 6.0, z: -14.6, w: 4.2, h: 19, rot: -0.25, phase: 4.1, op: 0.08 },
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
            float across = sin(vUv.x * 3.14159265);
            across = pow(max(0.0, across), 2.2);
            float vert = smoothstep(0.0, 0.72, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
            float pulse = 0.75 + 0.25 * sin(uTime * 0.45 + uPhase);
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

        void main() {
          // Pale turquoise-lit sand blending softly into deep underwater horizon haze
          vec3 sandLow = vec3(0.055, 0.225, 0.295);
          vec3 sandHigh = vec3(0.165, 0.445, 0.505);
          vec3 haze = vec3(0.024, 0.165, 0.265);

          float ripple = 0.5 + 0.5 * sin(vUv.x * 46.0 + sin(vUv.y * 16.0) * 1.6);
          float h = clamp(vElev * 0.5 + 0.5, 0.0, 1.0);
          vec3 col = mix(sandLow, sandHigh, h * 0.65 + ripple * 0.35);

          // Projected animated sunlight caustics across the sandy seabed
          vec2 p = vUv * vec2(18.0, 9.0);
          float c1 = sin(p.x * 1.7 + sin(p.y * 2.1 + uTime * 0.72) * 1.2 + uTime * 0.32);
          float c2 = cos(p.y * 2.3 - sin(p.x * 1.5 - uTime * 0.58) * 1.15 - uTime * 0.25);
          float caustics = smoothstep(0.55, 0.98, 0.5 + 0.5 * c1 * c2);
          col += vec3(0.32, 0.78, 0.86) * caustics * 0.26 * smoothstep(26.0, 10.0, vDepth);

          // Smooth distance fog into deep cove backdrop (zero hard edge!)
          float fog = smoothstep(11.0, 29.5, vDepth);
          col = mix(col, haze, fog);

          // Soft ambient vignette at bottom/outer corners
          float edge = smoothstep(0.0, 0.20, vUv.x) * smoothstep(1.0, 0.80, vUv.x);
          col *= 0.80 + 0.20 * edge;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
  }

  private buildSculptedSeabed(): void {
    const segsX = this.tier === 'low' ? 24 : 38;
    const segsY = this.tier === 'low' ? 12 : 18;
    const geo = new THREE.PlaneGeometry(62, 28, segsX, segsY);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      // Gentle rolling seabed dunes framing the outer edges lower in center
      const wings = Math.min(1, Math.abs(x) / 14);
      const z =
        Math.sin(x * 0.26 + 0.5) * 0.42 +
        Math.cos(y * 0.35 - 0.8) * 0.28 +
        wings * wings * 1.35 +
        Math.sin(x * 0.85 + y * 0.4) * 0.14;
      pos.setZ(i, z);
    }
    geo.computeVertexNormals();
    const seabed = new THREE.Mesh(geo, this.seabedMat);
    seabed.rotation.x = -Math.PI / 2 + 0.14;
    seabed.position.set(0, -6.2, -10.5);
    this.scene.add(seabed);
  }

  private buildCoralReefWings(): void {
    // Organic sculpted reef rock outcrops & branching coral clusters in outer background only
    const farCoralMat = new THREE.MeshBasicMaterial({
      color: '#0e4c63',
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    const midCoralMat = new THREE.MeshBasicMaterial({
      color: '#18687c',
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    const accentCoralMat = new THREE.MeshBasicMaterial({
      color: '#347d89',
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });

    const addCluster = (baseX: number, baseY: number, baseZ: number, side: number) => {
      // Rounded reef boulder base
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.5, 1), farCoralMat);
      rock.position.set(baseX, baseY, baseZ);
      rock.scale.set(1.45, 0.72, 0.9);
      this.scene.add(rock);

      // Soft branching sea-fan / staghorn arms
      const arms = [
        { dx: -0.65, h: 1.85, r: 0.19, rz: 0.28 * side, m: midCoralMat },
        { dx: -0.25, h: 2.35, r: 0.21, rz: 0.12 * side, m: accentCoralMat },
        { dx: 0.35, h: 1.95, r: 0.17, rz: -0.18 * side, m: midCoralMat },
        { dx: 0.8, h: 1.45, r: 0.15, rz: -0.34 * side, m: farCoralMat },
      ];
      for (const a of arms) {
        const stem = new THREE.Mesh(new THREE.CapsuleGeometry(a.r, a.h, 6, 10), a.m);
        stem.position.set(baseX + a.dx, baseY + a.h * 0.48, baseZ + 0.15);
        stem.rotation.z = a.rz;
        this.scene.add(stem);
        // Forked secondary branch
        const branch = new THREE.Mesh(new THREE.CapsuleGeometry(a.r * 0.68, a.h * 0.48, 5, 8), a.m);
        branch.position.set(baseX + a.dx + Math.sin(a.rz) * 0.36, baseY + a.h * 0.72, baseZ + 0.18);
        branch.rotation.z = a.rz * 1.9;
        this.scene.add(branch);
      }
    };

    addCluster(-11.4, -5.8, -12.6, 1);
    addCluster(11.6, -5.7, -12.8, -1);
    addCluster(-14.6, -5.3, -15.4, 1);
    addCluster(14.8, -5.2, -15.8, -1);
  }

  private buildAquaticFlora(): void {
    const count = this.tier === 'low' ? 6 : 14;
    const baseColors = ['#0f6770', '#137c80', '#1c8f83', '#1d6e7b'];

    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const idx = Math.floor(i / 2);
      const height = 2.6 + (idx % 3) * 1.1 + Math.random() * 0.7;
      const width = 0.22 + Math.random() * 0.14;

      const geo = new THREE.PlaneGeometry(width, height, 1, 8);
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
            vec3 col = mix(uColor * 0.58, uColor * 1.42 + vec3(0.06, 0.19, 0.21), vH);
            float alpha = mix(0.68, 0.26, vH);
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

  private createFishGeometry(): THREE.BufferGeometry {
    const positions: number[] = [];
    const addTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
      positions.push(...a, ...b, ...c);
    };

    const nose: [number, number, number] = [0.48, 0.0, 0.0];
    const topMid: [number, number, number] = [0.06, 0.21, 0.0];
    const botMid: [number, number, number] = [0.04, -0.18, 0.0];
    const leftMid: [number, number, number] = [0.08, 0.01, 0.085];
    const rightMid: [number, number, number] = [0.08, 0.01, -0.085];
    const tailBase: [number, number, number] = [-0.36, 0.0, 0.0];

    addTri(nose, topMid, leftMid);
    addTri(nose, rightMid, topMid);
    addTri(nose, leftMid, botMid);
    addTri(nose, botMid, rightMid);
    addTri(tailBase, leftMid, topMid);
    addTri(tailBase, topMid, rightMid);
    addTri(tailBase, botMid, leftMid);
    addTri(tailBase, rightMid, botMid);

    // Forked caudal tail fin
    const tTop: [number, number, number] = [-0.70, 0.25, 0.0];
    const tBot: [number, number, number] = [-0.70, -0.25, 0.0];
    const tNotch: [number, number, number] = [-0.50, 0.0, 0.0];
    addTri(tailBase, tTop, tNotch);
    addTri(tailBase, tNotch, tBot);

    // Dorsal + soft ventral fins
    addTri([0.12, 0.17, 0.0], [-0.08, 0.34, 0.0], [-0.24, 0.10, 0.0]);
    addTri([0.04, -0.16, 0.0], [-0.14, -0.27, 0.0], [-0.22, -0.08, 0.0]);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.computeVertexNormals();
    return geo;
  }

  private buildFishSchools(): void {
    const fishGeo = this.createFishGeometry();
    const total = this.tier === 'low' ? 5 : this.tier === 'medium' ? 8 : 11;

    const palettes = [
      { body: '#ff9d76', tail: '#ffd384', opacity: 0.58 },
      { body: '#7ee6f8', tail: '#cff8ff', opacity: 0.42 },
    ];

    for (let i = 0; i < total; i++) {
      const school = i < Math.ceil(total * 0.48) ? 0 : 1;
      const pal = palettes[school];
      const phase = Math.random() * Math.PI * 2;
      const swimSpeed = 4.8 + Math.random() * 2.2;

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
          uniform float uTime;
          uniform float uPhase;
          uniform float uSpeed;
          void main() {
            vTail = clamp((0.2 - position.x) / 0.90, 0.0, 1.0);
            vec3 p = position;
            float wag = sin(uTime * uSpeed + uPhase - position.x * 4.6);
            p.z += wag * vTail * vTail * 0.13;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          precision mediump float;
          varying float vTail;
          uniform vec3 uBodyColor;
          uniform vec3 uTailColor;
          uniform float uOpacity;
          void main() {
            vec3 col = mix(uBodyColor, uTailColor, vTail);
            // Soft silhouette atmospheric blending
            col = mix(col, vec3(0.18, 0.60, 0.72), 0.18);
            float alpha = uOpacity * (1.0 - vTail * 0.24);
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
        scale: (school === 0 ? 0.56 : 0.42) + Math.random() * 0.16,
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
      this.dummy.scale.setScalar(b.scale);
      this.dummy.updateMatrix();
      this.bubbleMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.bubbleMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.backdropMat.dispose();
    this.seabedMat.dispose();
    this.rayMats.forEach((m) => m.dispose());
    this.plantMaterials.forEach((m) => m.dispose());
    this.fishMaterials.forEach((m) => m.dispose());
    this.dustMesh.geometry.dispose();
    this.bubbleMesh.geometry.dispose();
  }
}
