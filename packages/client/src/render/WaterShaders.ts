import * as THREE from 'three';

/**
 * Custom GLSL shaders & procedural PBR surface maps for the physical Waterful toy.
 * Calibrated for studio product-photography realism, crisp cellular Voronoi caustics,
 * optical Fresnel bubbles, tactile molded ABS micro-grain, and mobile WebGL speed.
 */

export function createCausticsMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uJetLeft: { value: 0 },
      uJetRight: { value: 0 },
      uTopColor: { value: new THREE.Color('#c2f6ff') },
      uMidColor: { value: new THREE.Color('#1d96c4') },
      uBottomColor: { value: new THREE.Color('#063b5e') },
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
      uniform float uJetLeft;
      uniform float uJetRight;
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uBottomColor;

      vec2 hash22(vec2 p) {
        p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
        return fract(sin(p) * 43758.5453);
      }

      // Fast smooth cellular caustic ridge network (crisp sunlit filaments)
      float causticCell(vec2 p, float t) {
        vec2 n = floor(p);
        vec2 f = fract(p);
        float md = 8.0;
        float md2 = 8.0;
        for (int j = -1; j <= 1; j++) {
          for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 o = hash22(n + g);
            o = 0.5 + 0.42 * sin(t + 6.2831 * o);
            vec2 r = g + o - f;
            float d = dot(r, r);
            if (d < md) {
              md2 = md;
              md = d;
            } else if (d < md2) {
              md2 = d;
            }
          }
        }
        float edge = sqrt(md2) - sqrt(md);
        return pow(clamp(1.0 - edge * 2.15, 0.0, 1.0), 3.4);
      }

      void main() {
        vec2 uv = vUv;

        // Beer-Lambert optical water depth absorption gradient
        vec3 col = mix(uBottomColor, uMidColor, smoothstep(0.0, 0.56, uv.y));
        col = mix(col, uTopColor, smoothstep(0.54, 1.0, uv.y));

        // Soft sunlit window arch behind the rings for bright foreground readability
        float backArch = exp(-pow((uv.x - 0.5) * 1.95, 2.0)) * smoothstep(0.36, 1.0, uv.y);
        col += vec3(0.46, 0.90, 0.96) * backArch * 0.24;

        // Subtle internal diagonal light shafts penetrating the sealed tank
        float sc = uv.x * 5.2 + uv.y * 1.5;
        float rays = pow(0.5 + 0.5 * sin(sc + uTime * 0.42), 5.0) * 0.55
                   + pow(0.5 + 0.5 * sin(sc * 1.85 - uTime * 0.26 + 1.4), 6.0) * 0.45;
        col += vec3(0.76, 0.98, 1.0) * rays * smoothstep(0.08, 0.95, uv.y) * 0.16;

        // Dual-octave cellular Voronoi caustics with delicate RGB chromatic dispersion
        vec2 cUv = uv * vec2(5.2, 6.4) + vec2(uTime * 0.06, -uTime * 0.04);
        float cR = causticCell(cUv + vec2(0.015, 0.0), uTime * 1.05);
        float cG = causticCell(cUv, uTime * 1.05);
        float cB = causticCell(cUv - vec2(0.015, 0.008), uTime * 1.05);

        vec2 cUv2 = uv * vec2(8.6, 10.2) * mat2(0.84, -0.54, 0.54, 0.84) + vec2(-uTime * 0.05, uTime * 0.07);
        float fine = causticCell(cUv2, uTime * 0.85 + 2.1);

        float jetBoost = (uJetLeft * exp(-pow((uv.x - 0.175) * 4.0, 2.0)) +
                          uJetRight * exp(-pow((uv.x - 0.825) * 4.0, 2.0)));
        float causticStrength = (0.30 + 0.64 * smoothstep(0.05, 0.95, uv.y) + jetBoost * 0.80);
        vec3 dispersed = vec3(cR * 0.72, cG * 0.94, cB * 1.04) * 0.20 + vec3(0.82, 0.99, 1.0) * fine * 0.10;
        col += dispersed * causticStrength;

        // Luminous reactive pressure uplight cones & acoustic ripples above each nozzle
        if (uJetLeft > 0.03) {
          float dL = distance(uv, vec2(0.175, 0.02));
          float ringL = sin(dL * 34.0 - uTime * 14.0) * exp(-dL * 3.1);
          float glowL = exp(-pow((uv.x - 0.175) * 3.8, 2.0)) * smoothstep(0.90, 0.0, uv.y);
          col += vec3(0.70, 0.98, 1.0) * (max(0.0, ringL) * 0.24 + glowL * 0.18) * uJetLeft;
        }
        if (uJetRight > 0.03) {
          float dR = distance(uv, vec2(0.825, 0.02));
          float ringR = sin(dR * 34.0 - uTime * 14.0) * exp(-dR * 3.1);
          float glowR = exp(-pow((uv.x - 0.825) * 3.8, 2.0)) * smoothstep(0.90, 0.0, uv.y);
          col += vec3(0.70, 0.98, 1.0) * (max(0.0, ringR) * 0.24 + glowR * 0.18) * uJetRight;
        }

        // Subtle thick acrylic side-wall optical internal tint framing left/right walls
        float rimX = smoothstep(0.11, 0.0, uv.x) + smoothstep(0.89, 1.0, uv.x);
        col += vec3(0.16, 0.62, 0.80) * rimX * 0.18;

        // Soft interior contact occlusion at bottom & corners so white pegs & rings pop cleanly
        float vigX = smoothstep(0.0, 0.16, uv.x) * smoothstep(1.0, 0.84, uv.x);
        float vigY = smoothstep(0.0, 0.14, uv.y);
        col *= 0.76 + 0.24 * (vigX * vigY);

        // Micro specular sparkle floating near upper water layer
        float sp = pow(max(0.0, sin(uv.x * 58.0 + uTime * 0.85) * sin(uv.y * 62.0 - uTime * 1.15)), 24.0);
        col += vec3(1.0) * sp * 0.10 * uv.y;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
    depthWrite: true,
  });
}

export function createWaterSurfaceMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uJetLeft: { value: 0 },
      uJetRight: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vWave;
      varying float vSlope;
      uniform float uTime;
      uniform float uJetLeft;
      uniform float uJetRight;

      float waveHeight(vec2 p, vec2 uv) {
        float jetAmp = uJetLeft + uJetRight;
        float leftDist = abs(uv.x - 0.175);
        float rightDist = abs(uv.x - 0.825);
        // Smooth capillary ripples (avoids harsh sawtooth crests seen in earlier builds)
        float swell = sin(p.x * 1.85 + uTime * 2.1) * 0.022
                    + sin(p.x * 3.7 - uTime * 2.9 + p.y * 2.2) * (0.014 + jetAmp * 0.026);
        float ringL = sin(leftDist * 14.0 - uTime * 11.0) * uJetLeft * exp(-leftDist * 3.6) * 0.048;
        float ringR = sin(rightDist * 14.0 - uTime * 11.0) * uJetRight * exp(-rightDist * 3.6) * 0.048;
        // Subtle upward capillary meniscus curve clinging to front/back/side acrylic walls
        float wallEdge = pow(max(0.0, abs(uv.y * 2.0 - 1.0)), 3.2) * 0.036
                       + pow(max(0.0, abs(uv.x * 2.0 - 1.0)), 5.0) * 0.028;
        return swell + ringL + ringR + wallEdge;
      }

      void main() {
        vUv = uv;
        vec3 pos = position;
        float w = waveHeight(pos.xz, uv);
        float wx = waveHeight(pos.xz + vec2(0.08, 0.0), uv + vec2(0.012, 0.0));
        pos.y += w;
        vWave = w;
        vSlope = (wx - w) * 10.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision mediump float;
      varying vec2 vUv;
      varying float vWave;
      varying float vSlope;

      void main() {
        // Glossy curved glass-water meniscus line + underside total-internal-reflection glint
        float meniscus = smoothstep(0.24, 0.0, vUv.y) + smoothstep(0.76, 1.0, vUv.y);
        float sideMeniscus = smoothstep(0.08, 0.0, vUv.x) + smoothstep(0.92, 1.0, vUv.x);
        float crest = smoothstep(0.02, 0.08, abs(vSlope)) * 0.72 + smoothstep(0.028, 0.075, vWave) * 0.38;
        float highlight = clamp(crest + meniscus * 0.65 + sideMeniscus * 0.42, 0.0, 1.0);

        vec3 waterBody = vec3(0.24, 0.76, 0.92);
        vec3 tirGlint = vec3(0.95, 1.0, 1.0);
        vec3 col = mix(waterBody, tirGlint, highlight * 0.92);
        float alpha = 0.44 + highlight * 0.46;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
      }
    `,
  });
}

export function createJetPlumeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPower: { value: 0 },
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
      uniform float uPower;

      void main() {
        if (uPower <= 0.02) discard;
        float coneHalfWidth = mix(0.20, 0.92, pow(vUv.y, 0.64));
        float distX = abs(vUv.x * 2.0 - 1.0) / coneHalfWidth;
        float horiz = smoothstep(1.0, 0.08, distX);
        float vert = smoothstep(0.0, 0.05, vUv.y) * smoothstep(1.0, 0.14, vUv.y);
        float streaks = 0.56 + 0.44 * sin(vUv.y * 30.0 - uTime * 22.0 + sin(vUv.x * 16.0));
        float bands = pow(max(0.0, sin(vUv.y * 15.0 - uTime * 16.0)), 6.0) * 0.75;
        float alpha = horiz * vert * (0.42 * streaks + bands) * min(1.0, uPower * 1.2) * 0.56;
        vec3 col = mix(vec3(0.56, 0.95, 1.0), vec3(1.0), bands);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

export function createAcrylicGlassMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {},
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mv.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      precision mediump float;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;

      void main() {
        vec3 V = normalize(vViewPos);
        vec3 N = normalize(vNormalView);
        float fresnel = pow(1.0 - max(0.0, abs(dot(N, V))), 2.8);

        // Ultra-clean diagonal studio softbox reflection keeping rings vivid & readable
        float diag1 = smoothstep(0.115, 0.0, abs((vUv.x * 0.84 + vUv.y * 0.54) - 0.34));
        float diag2 = smoothstep(0.022, 0.0, abs((vUv.x * 0.84 + vUv.y * 0.54) - 0.47));

        // Crisp sealed top air-pocket inner glint right above the water meniscus
        float airBand = smoothstep(0.955, 0.992, vUv.y) * smoothstep(1.0, 0.995, vUv.y) * 0.14;

        // Thick molded acrylic optical edge refraction bevels
        float bevelL = smoothstep(0.048, 0.0, vUv.x) * 0.18;
        float bevelR = smoothstep(0.952, 1.0, vUv.x) * 0.15;
        float bevelT = smoothstep(0.96, 1.0, vUv.y) * 0.20;
        float bevelB = smoothstep(0.042, 0.0, vUv.y) * 0.12;
        float edgeBevel = bevelL + bevelR + bevelT + bevelB;

        float alpha = diag1 * 0.048 + diag2 * 0.045 + airBand + edgeBevel + fresnel * 0.09;
        vec3 tint = mix(vec3(1.0), vec3(0.76, 0.96, 1.0), clamp(edgeBevel * 2.4 + fresnel * 0.7, 0.0, 1.0));
        gl_FragColor = vec4(tint, clamp(alpha, 0.0, 0.28));
      }
    `,
  });
}

/**
 * Optical Fresnel underwater air bubble shader — works seamlessly on InstancedMesh.
 * Renders a crystal-clear refracted interior, crisp white-aqua grazing rim, subtle
 * pearl iridescence, and a sharp overhead daylight specular highlight dot.
 */
export function createBubbleMaterial(tintHex = '#e6fcff', opacityScale = 1.0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTint: { value: new THREE.Color(tintHex) },
      uOpacityScale: { value: opacityScale },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vec4 localPos = vec4(position, 1.0);
        vec3 localNormal = normal;
        #ifdef USE_INSTANCING
          vec4 worldPos = modelMatrix * instanceMatrix * localPos;
          vec3 worldNormal = mat3(modelMatrix) * mat3(instanceMatrix) * localNormal;
          vec4 mv = viewMatrix * worldPos;
          vNormalView = normalize(mat3(viewMatrix) * worldNormal);
        #else
          vec4 mv = modelViewMatrix * localPos;
          vNormalView = normalize(normalMatrix * localNormal);
        #endif
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      precision mediump float;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      uniform vec3 uTint;
      uniform float uOpacityScale;

      void main() {
        vec3 N = normalize(vNormalView);
        vec3 V = normalize(vViewDir);
        float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 2.3);

        // Dual studio-sunlight specular catchlights (top-right key + subtle lower bounce)
        vec3 L1 = normalize(vec3(0.45, 0.78, 0.55));
        vec3 H1 = normalize(L1 + V);
        float spec1 = pow(max(0.0, dot(N, H1)), 38.0);

        vec3 L2 = normalize(vec3(-0.6, -0.45, 0.45));
        vec3 H2 = normalize(L2 + V);
        float spec2 = pow(max(0.0, dot(N, H2)), 18.0) * 0.45;

        // Subtle pearl-cyan grazing iridescence
        vec3 irid = mix(uTint, vec3(0.75, 0.96, 1.0), smoothstep(0.2, 0.9, fresnel));
        irid += vec3(0.14, 0.04, 0.12) * pow(1.0 - ndv, 4.2) * 0.45;

        vec3 col = irid * (0.45 + fresnel * 0.75) + vec3(1.0) * (spec1 * 1.15 + spec2 * 0.42);
        float alpha = (0.07 + fresnel * 0.74 + spec1 * 0.85 + spec2 * 0.25) * uOpacityScale;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
      }
    `,
  });
}

/**
 * Molded ABS micro-grain & subtle hairline handling scratches roughness map.
 */
export function createPlasticRoughnessMap(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#383838'; // ~0.22 satin-gloss ABS base roughness
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 1100; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 0.6 + Math.random() * 3.4;
    const shade = 44 + Math.floor(Math.random() * 34);
    ctx.fillStyle = `rgba(${shade},${shade},${shade},0.16)`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle handling micro-scratches catching studio softbox light
  ctx.strokeStyle = 'rgba(135,135,135,0.18)';
  for (let i = 0; i < 85; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const len = 8 + Math.random() * 28;
    const ang = Math.random() * Math.PI * 2;
    ctx.lineWidth = 0.5 + Math.random() * 0.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

/**
 * Procedural tangent-space normal map matching fine injection-molded ABS pebble grain
 * plus delicate hairline scuffs so casings feel manufactured, never CG-flat.
 */
export function createPlasticNormalMap(): THREE.CanvasTexture {
  const size = 256;
  const height = new Float32Array(size * size);

  // Subtle deterministic-feeling molded pebble micro-relief
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const n1 = Math.sin(x * 0.62 + Math.cos(y * 0.58) * 1.4);
      const n2 = Math.cos(y * 0.87 - Math.sin(x * 0.74) * 1.2);
      const grain = (Math.random() - 0.5) * 0.55;
      height[idx] = n1 * 0.16 + n2 * 0.16 + grain;
    }
  }

  // Carve delicate shallow handling scratches into the heightfield
  for (let s = 0; s < 55; s++) {
    let x = Math.random() * size;
    let y = Math.random() * size;
    const ang = Math.random() * Math.PI * 2;
    const steps = 10 + Math.floor(Math.random() * 28);
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    for (let k = 0; k < steps; k++) {
      const ix = ((Math.round(x) % size) + size) % size;
      const iy = ((Math.round(y) % size) + size) % size;
      height[iy * size + ix] -= 0.7;
      x += dx;
      y += dy;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const strength = 1.6;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (height[y * size + xp] - height[y * size + xm]) * strength;
      const dy = (height[yp * size + x] - height[ym * size + x]) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      const o = (y * size + x) * 4;
      img.data[o] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      img.data[o + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      img.data[o + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

/**
 * Satin-gloss molded ABS roughness map with faint parting seam for rings.
 */
export function createRingRoughnessMap(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#292929';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 280; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const shade = 34 + Math.floor(Math.random() * 28);
    ctx.fillStyle = `rgba(${shade},${shade},${shade},0.22)`;
    ctx.fillRect(x, y, 2 + Math.random() * 3, 1 + Math.random() * 2);
  }
  ctx.strokeStyle = 'rgba(110,110,110,0.28)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, size / 2);
  ctx.lineTo(size, size / 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/**
 * Concentric fine elastomer grain bump map for sculpted tactile yellow push domes.
 */
export function createButtonBumpMap(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  // Seamless horizontal bands so LatheGeometry UV wrap has zero 6-o'clock crease
  for (let y = 0; y < size; y += 4) {
    const shade = (y / 4) % 2 === 0 ? 144 : 112;
    ctx.fillStyle = `rgba(${shade},${shade},${shade},0.30)`;
    ctx.fillRect(0, y, size, 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createSoftShadowTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 3, 32, 32, 30);
  g.addColorStop(0, 'rgba(2, 28, 48, 0.56)');
  g.addColorStop(0.52, 'rgba(2, 28, 48, 0.22)');
  g.addColorStop(1, 'rgba(2, 28, 48, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

/**
 * Embossed vintage molded WATERFUL nameplate albedo texture.
 */
export function createBrandBadgeTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 112;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 58px "M PLUS Rounded 1c", system-ui, sans-serif';
  // Subtle molded recess halo beneath letters
  ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
  ctx.fillText('WATERFUL', w / 2, h / 2 + 3.5);
  // Crisp pearlescent relief ink catching studio overhead light
  const grad = ctx.createLinearGradient(0, 20, 0, h - 22);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.58, '#f0f8fc');
  grad.addColorStop(1, '#d3e5f0');
  ctx.fillStyle = grad;
  ctx.fillText('WATERFUL', w / 2, h / 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Matching Sobel-derived normal map for the WATERFUL nameplate so studio PBR
 * directional lights glint realistically across the raised letter bevels.
 */
export function createBrandBadgeNormalMap(): THREE.CanvasTexture {
  const w = 512;
  const h = 112;
  const hCanvas = document.createElement('canvas');
  hCanvas.width = w;
  hCanvas.height = h;
  const hCtx = hCanvas.getContext('2d')!;
  hCtx.fillStyle = '#000';
  hCtx.fillRect(0, 0, w, h);
  hCtx.filter = 'blur(1.4px)';
  hCtx.textAlign = 'center';
  hCtx.textBaseline = 'middle';
  hCtx.font = '900 58px "M PLUS Rounded 1c", system-ui, sans-serif';
  hCtx.fillStyle = '#fff';
  hCtx.fillText('WATERFUL', w / 2, h / 2);
  hCtx.filter = 'none';

  const src = hCtx.getImageData(0, 0, w, h).data;
  const nCanvas = document.createElement('canvas');
  nCanvas.width = w;
  nCanvas.height = h;
  const nCtx = nCanvas.getContext('2d')!;
  const dst = nCtx.createImageData(w, h);
  const sample = (x: number, y: number) =>
    src[(Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))) * 4] / 255;

  const strength = 3.2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (sample(x + 1, y) - sample(x - 1, y)) * strength;
      const dy = (sample(x, y + 1) - sample(x, y - 1)) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const inv = 1.0 / Math.hypot(nx, ny, nz);
      const o = (y * w + x) * 4;
      dst.data[o] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      dst.data[o + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      dst.data[o + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      dst.data[o + 3] = 255;
    }
  }
  nCtx.putImageData(dst, 0, 0);
  return new THREE.CanvasTexture(nCanvas);
}
