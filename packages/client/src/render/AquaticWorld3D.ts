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
 * Dedicated client-side miniature aquatic world rendered behind the handheld
 * Waterful toy(s). Purely cosmetic — generates zero multiplayer network traffic
 * and never obstructs gameplay inside the toy chamber.
 */
export class AquaticWorld3D {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;

  private backdropMat: THREE.ShaderMaterial;
  private fishMeshes: THREE.Mesh[] = [];
  private fishStates: FishState[] = [];
  private fishMaterials: THREE.ShaderMaterial[] = [];
  private plantMeshes: THREE.Mesh[] = [];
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

    this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 80);
    this.camera.position.set(0, 0, 12);
    this.camera.lookAt(0, 0, -6);

    // 1. Volumetric underwater backdrop with sunbeams, depth gradient & sandy seabed glow
    this.backdropMat = this.createBackdropMaterial();
    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(52, 30), this.backdropMat);
    backdrop.position.set(0, 0, -18);
    this.scene.add(backdrop);

    // Soft distant reef mounds / sand dunes framing bottom horizon
    this.buildSeabedSilhouette();

    // 2. Restrained swaying seagrass & coral accents tucked softly into far lower corners
    this.buildAquaticFlora();

    // 3. Ambient tropical fish schools with smooth sinusoidal vertex-shader swimming
    this.buildFishSchools();

    // 4. Layered depth particles (underwater light motes / dust)
    const dustCount = tier === 'low' ? 32 : tier === 'medium' ? 60 : 96;
    const dustGeo = new THREE.SphereGeometry(0.045, 6, 5);
    const dustMat = new THREE.MeshBasicMaterial({
      color: '#ccf6ff',
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.dustMesh = new THREE.InstancedMesh(dustGeo, dustMat, dustCount);
    this.dustMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < dustCount; i++) {
      this.dustData.push({
        x: (Math.random() - 0.5) * 32,
        y: (Math.random() - 0.5) * 18,
        z: -2 - Math.random() * 13,
        vy: 0.08 + Math.random() * 0.22,
        drift: 0.18 + Math.random() * 0.35,
        phase: Math.random() * Math.PI * 2,
        scale: 0.45 + Math.random() * 1.15,
      });
    }
    this.scene.add(this.dustMesh);

    // 5. Gentle rising background micro-bubble streams at far edges
    const bgBubbleCount = tier === 'low' ? 18 : tier === 'medium' ? 32 : 48;
    const bGeo = new THREE.SphereGeometry(0.09, 8, 7);
    const bMat = new THREE.MeshBasicMaterial({
      color: '#d9faff',
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.bubbleMesh = new THREE.InstancedMesh(bGeo, bMat, bgBubbleCount);
    this.bubbleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < bgBubbleCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const clusterX = side * (6.5 + Math.random() * 6.5);
      this.bubbleData.push({
        x: clusterX,
        y: -10 + Math.random() * 20,
        z: -5 - Math.random() * 8,
        vy: 0.55 + Math.random() * 0.9,
        phase: Math.random() * Math.PI * 2,
        scale: 0.4 + Math.random() * 1.1,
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

          // Rich sunlit ocean surface fading down to serene deep abyssal teal
          vec3 deepCol = vec3(0.016, 0.082, 0.145);
          vec3 midCol = vec3(0.032, 0.205, 0.315);
          vec3 surfCol = vec3(0.11, 0.48, 0.64);
          vec3 glowCol = vec3(0.42, 0.86, 0.94);

          vec3 col = mix(deepCol, midCol, smoothstep(0.04, 0.52, uv.y));
          col = mix(col, surfCol, smoothstep(0.48, 0.96, uv.y));

          // Soft sunlit surface pool centered gently overhead
          float topPool = exp(-pow((uv.x - 0.52) * 2.1, 2.0)) * smoothstep(0.35, 1.0, uv.y);
          col += glowCol * topPool * (0.28 + uEnergy * 0.08);

          // Diagonal animated underwater god rays (sunbeams)
          float rayA = pow(0.5 + 0.5 * sin(uv.x * 13.0 + uv.y * 4.5 - uTime * 0.22), 5.0);
          float rayB = pow(0.5 + 0.5 * sin(uv.x * 21.0 + uv.y * 5.2 + uTime * 0.16 + 1.8), 6.0);
          float rayMask = smoothstep(0.18, 0.98, uv.y) * smoothstep(0.0, 0.25, uv.x) * smoothstep(1.0, 0.75, uv.x);
          col += vec3(0.52, 0.92, 0.98) * (rayA * 0.65 + rayB * 0.35) * rayMask * (0.14 + uEnergy * 0.04);

          // Distant sandy seabed horizon shimmer
          float dune = 0.09 + 0.025 * sin(uv.x * 7.2 + 0.6) + 0.015 * sin(uv.x * 14.5 - 1.2);
          float sandMask = smoothstep(dune + 0.05, dune - 0.02, uv.y);
          vec3 sandCol = vec3(0.038, 0.14, 0.195);
          float sandCaustic = smoothstep(0.62, 0.96, sin(uv.x * 32.0 + uTime * 0.55) * sin(uv.y * 28.0 - uTime * 0.4));
          sandCol += vec3(0.12, 0.42, 0.52) * sandCaustic * 0.22;
          col = mix(col, sandCol, sandMask * 0.85);

          // Soft atmospheric corner vignette keeps foreground toy as star attraction
          float d = distance(uv, vec2(0.5, 0.54));
          col *= 1.0 - smoothstep(0.36, 0.88, d) * 0.34;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
  }

  private buildSeabedSilhouette(): void {
    // Distant muted coral/stone hills for parallax depth
    const ridgeMat = new THREE.MeshBasicMaterial({
      color: '#062033',
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    const specs = [
      { x: -13.5, y: -7.8, z: -13.5, rx: 5.5, ry: 2.2 },
      { x: 13.8, y: -7.6, z: -14.0, rx: 6.2, ry: 2.4 },
      { x: -6.5, y: -8.6, z: -15.5, rx: 4.8, ry: 1.5 },
      { x: 7.2, y: -8.8, z: -15.2, rx: 5.2, ry: 1.6 },
    ];
    for (const s of specs) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), ridgeMat);
      m.position.set(s.x, s.y, s.z);
      m.scale.set(s.rx, s.ry, 1.8);
      this.scene.add(m);
    }
  }

  private buildAquaticFlora(): void {
    // Restrained translucent seagrass blades tucked gently in far lower left & right corners
    const count = this.tier === 'low' ? 6 : 12;
    const baseColors = ['#0c5e69', '#0e747a', '#16877e', '#1a6875'];

    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const idx = Math.floor(i / 2);
      const height = 2.8 + (idx % 3) * 1.15 + Math.random() * 0.6;
      const width = 0.24 + Math.random() * 0.14;

      const geo = new THREE.PlaneGeometry(width, height, 1, 8);
      geo.translate(0, height / 2, 0);
      // Taper blade gracefully toward its tip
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
            p.x += sin(uTime * 0.95 + uPhase + vH * 2.2) * 0.42 * bend;
            p.z += cos(uTime * 0.65 + uPhase) * 0.12 * bend;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          precision mediump float;
          varying float vH;
          uniform vec3 uColor;
          void main() {
            vec3 col = mix(uColor * 0.62, uColor * 1.38 + vec3(0.05, 0.16, 0.18), vH);
            float alpha = mix(0.62, 0.30, vH);
            gl_FragColor = vec4(col, alpha);
          }
        `,
      });
      this.plantMaterials.push(mat);

      const blade = new THREE.Mesh(geo, mat);
      blade.position.set(
        side * (7.2 + idx * 0.95 + (Math.random() - 0.5) * 0.45),
        -7.4 + (idx % 2) * 0.25,
        -8.5 - (idx % 3) * 1.5
      );
      blade.rotation.z = side * (0.08 + (idx % 3) * 0.06);
      blade.rotation.y = (Math.random() - 0.5) * 0.6;
      this.scene.add(blade);
      this.plantMeshes.push(blade);
    }

    // Subtle coral silhouettes nestled deep in the outer corners
    const coralMat = new THREE.MeshBasicMaterial({
      color: '#1b5f73',
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });
    const coralBranches = [
      { x: -10.8, y: -6.5, z: -11.5, h: 2.2, r: 0.22, rz: 0.25 },
      { x: -10.2, y: -6.6, z: -11.4, h: 1.7, r: 0.18, rz: -0.22 },
      { x: 10.6, y: -6.5, z: -11.8, h: 2.0, r: 0.20, rz: -0.26 },
      { x: 10.1, y: -6.7, z: -11.7, h: 1.5, r: 0.16, rz: 0.22 },
    ];
    for (const c of coralBranches) {
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(c.r, c.h, 6, 10), coralMat);
      m.position.set(c.x, c.y + c.h * 0.35, c.z);
      m.rotation.z = c.rz;
      this.scene.add(m);
    }
  }

  /**
   * Creates a sleek low-poly tropical fish geometry oriented with head at +X
   * and forked tail fin at -X so vertex-shader undulation feels organic.
   */
  private createFishGeometry(): THREE.BufferGeometry {
    const positions: number[] = [];
    const addTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
      positions.push(...a, ...b, ...c);
    };

    // Diamond-tapered sleek body (head +X=0.45, mid X=0.05, tail base X=-0.36)
    const nose: [number, number, number] = [0.46, 0.0, 0.0];
    const topMid: [number, number, number] = [0.06, 0.20, 0.0];
    const botMid: [number, number, number] = [0.04, -0.17, 0.0];
    const leftMid: [number, number, number] = [0.08, 0.01, 0.085];
    const rightMid: [number, number, number] = [0.08, 0.01, -0.085];
    const tailBase: [number, number, number] = [-0.36, 0.0, 0.0];

    // Front body pyramid
    addTri(nose, topMid, leftMid);
    addTri(nose, rightMid, topMid);
    addTri(nose, leftMid, botMid);
    addTri(nose, botMid, rightMid);
    // Rear body taper
    addTri(tailBase, leftMid, topMid);
    addTri(tailBase, topMid, rightMid);
    addTri(tailBase, botMid, leftMid);
    addTri(tailBase, rightMid, botMid);

    // Forked caudal tail fin
    const tTop: [number, number, number] = [-0.68, 0.24, 0.0];
    const tBot: [number, number, number] = [-0.68, -0.24, 0.0];
    const tNotch: [number, number, number] = [-0.50, 0.0, 0.0];
    addTri(tailBase, tTop, tNotch);
    addTri(tailBase, tNotch, tBot);

    // Delicate dorsal fin
    addTri([0.10, 0.16, 0.0], [-0.08, 0.32, 0.0], [-0.22, 0.10, 0.0]);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.computeVertexNormals();
    return geo;
  }

  private buildFishSchools(): void {
    const fishGeo = this.createFishGeometry();
    const total = this.tier === 'low' ? 4 : this.tier === 'medium' ? 7 : 10;

    // Two harmonious miniature palettes: sunlit coral-gold & luminous aqua-silver
    const palettes = [
      { body: '#ff9e7d', tail: '#ffd27d', opacity: 0.56 },
      { body: '#7be8ff', tail: '#ccf8ff', opacity: 0.44 },
    ];

    for (let i = 0; i < total; i++) {
      const school = i < Math.ceil(total * 0.5) ? 0 : 1;
      const pal = palettes[school];
      const phase = Math.random() * Math.PI * 2;
      const swimSpeed = 5.2 + Math.random() * 2.4;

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
            vTail = clamp((0.2 - position.x) / 0.88, 0.0, 1.0);
            vec3 p = position;
            float wag = sin(uTime * uSpeed + uPhase - position.x * 4.8);
            p.z += wag * vTail * vTail * 0.12;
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
            float alpha = uOpacity * (1.0 - vTail * 0.25);
            gl_FragColor = vec4(col, alpha);
          }
        `,
      });
      this.fishMaterials.push(mat);

      const mesh = new THREE.Mesh(fishGeo, mat);
      this.scene.add(mesh);
      this.fishMeshes.push(mesh);

      const inSchoolIdx = school === 0 ? i : i - Math.ceil(total * 0.5);
      this.fishStates.push({
        school,
        baseX: school === 0 ? -1.5 : 1.5,
        baseY: school === 0 ? 1.8 : -1.4,
        z: -6.5 - school * 2.8 - Math.random() * 2.5,
        ampX: school === 0 ? 9.8 : 10.6,
        ampY: school === 0 ? 2.1 : 1.85,
        speed: (school === 0 ? 0.14 : -0.115) * (0.9 + Math.random() * 0.18),
        phase: school === 0 ? 0.3 : 2.9,
        scale: (school === 0 ? 0.58 : 0.44) + Math.random() * 0.18,
        offsetX: (inSchoolIdx - 1.5) * 0.95 + (Math.random() - 0.5) * 0.35,
        offsetY: (Math.random() - 0.5) * 0.95,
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
    this.camera.position.x += (this.swayX * 0.65 - this.camera.position.x) * Math.min(1, dt * 3.0);
    this.camera.position.y += (-this.swayY * 0.35 - this.camera.position.y) * Math.min(1, dt * 3.0);
    this.camera.lookAt(0, 0, -6);
    this.camera.updateProjectionMatrix();

    this.backdropMat.uniforms.uTime.value = this.time;
    this.backdropMat.uniforms.uEnergy.value = Math.min(1, jetEnergy);

    for (const mat of this.plantMaterials) {
      mat.uniforms.uTime.value = this.time;
    }

    // Update ambient swimming fish along graceful curved paths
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
      // Flip cleanly along Y when swimming left vs right so dorsal fin always points up
      if (dx >= 0) {
        mesh.rotation.y = 0;
        mesh.rotation.z = Math.atan2(dy, Math.max(0.01, dx)) * 0.5;
      } else {
        mesh.rotation.y = Math.PI;
        mesh.rotation.z = Math.atan2(dy, Math.max(0.01, -dx)) * 0.5;
      }

      this.fishMaterials[i].uniforms.uTime.value = this.time;
    }

    // Update depth dust motes
    for (let i = 0; i < this.dustData.length; i++) {
      const p = this.dustData[i];
      p.y += p.vy * dt * motionScale;
      if (p.y > 9.5) p.y = -9.5;
      const px = p.x + Math.sin(this.time * 0.55 + p.phase) * p.drift;
      this.dummy.position.set(px, p.y, p.z);
      this.dummy.scale.setScalar(p.scale);
      this.dummy.updateMatrix();
      this.dustMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;

    // Update rising background micro-bubble streams
    for (let i = 0; i < this.bubbleData.length; i++) {
      const b = this.bubbleData[i];
      b.y += (b.vy + jetEnergy * 0.35) * dt * motionScale;
      if (b.y > 10) b.y = -10;
      const bx = b.x + Math.sin(this.time * 1.4 + b.phase + b.y * 0.45) * 0.35;
      this.dummy.position.set(bx, b.y, b.z);
      this.dummy.scale.setScalar(b.scale);
      this.dummy.updateMatrix();
      this.bubbleMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.bubbleMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.backdropMat.dispose();
    this.plantMaterials.forEach((m) => m.dispose());
    this.fishMaterials.forEach((m) => m.dispose());
    this.dustMesh.geometry.dispose();
    this.bubbleMesh.geometry.dispose();
  }
}
