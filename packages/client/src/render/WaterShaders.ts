import * as THREE from 'three';

/**
 * Custom GLSL shaders & procedural surface maps for the physical Waterful toy.
 * Calibrated for natural product-photography reflections, optical water depth,
 * crisp readable rings, and mobile WebGL performance.
 */

export function createCausticsMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uJetLeft: { value: 0 },
      uJetRight: { value: 0 },
      uTopColor: { value: new THREE.Color('#c8f6ff') },
      uMidColor: { value: new THREE.Color('#279ec9') },
      uBottomColor: { value: new THREE.Color('#084369') },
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

      void main() {
        vec2 uv = vUv;
        // Layered optical depth absorption gradient
        vec3 col = mix(uBottomColor, uMidColor, smoothstep(0.0, 0.56, uv.y));
        col = mix(col, uTopColor, smoothstep(0.58, 1.0, uv.y));

        // Subtle printed underwater backdrop vignette reminiscent of vintage Waterfuls art
        float backArch = exp(-pow((uv.x - 0.5) * 2.1, 2.0)) * smoothstep(0.45, 1.0, uv.y);
        col += vec3(0.58, 0.94, 0.98) * backArch * 0.22;

        // Internal soft diagonal light shafts
        float sc = uv.x * 5.6 + uv.y * 1.6;
        float rays = pow(0.5 + 0.5 * sin(sc + uTime * 0.45), 4.0) * 0.58
                   + pow(0.5 + 0.5 * sin(sc * 1.75 - uTime * 0.30 + 1.3), 5.0) * 0.42;
        col += vec3(0.76, 0.98, 1.0) * rays * smoothstep(0.06, 0.96, uv.y) * 0.20;

        // Crisp dual-layer refracted caustic interference web
        vec2 p1 = uv * vec2(5.0, 6.2);
        float cA = sin(p1.x * 2.3 + sin(p1.y * 1.9 + uTime * 1.1) * 1.35 + uTime * 0.42);
        float cB = cos(p1.y * 2.7 - sin(p1.x * 2.0 - uTime * 0.88) * 1.25 - uTime * 0.30);
        float net1 = smoothstep(0.58, 0.98, 0.5 + 0.5 * cA * cB);

        vec2 p2 = uv * vec2(7.2, 8.4) + vec2(1.7, -0.9);
        float cC = sin(p2.x * 1.9 - sin(p2.y * 2.2 - uTime * 0.78) * 1.1);
        float cD = cos(p2.y * 2.1 + sin(p2.x * 1.7 + uTime * 0.66) * 1.1);
        float net2 = smoothstep(0.68, 0.99, 0.5 + 0.5 * cC * cD);

        float jetBoost = (uJetLeft * exp(-pow((uv.x - 0.175) * 4.2, 2.0)) +
                          uJetRight * exp(-pow((uv.x - 0.825) * 4.2, 2.0)));
        col += vec3(0.84, 0.99, 1.0) * (net1 * 0.16 + net2 * 0.12) * (0.62 + 0.55 * uv.y + jetBoost * 0.68);

        // Luminous reactive pressure uplight cones above each nozzle
        if (uJetLeft > 0.03) {
          float dL = distance(uv, vec2(0.175, 0.02));
          float ringL = sin(dL * 30.0 - uTime * 13.5) * exp(-dL * 2.9);
          float glowL = exp(-pow((uv.x - 0.175) * 4.0, 2.0)) * smoothstep(0.88, 0.0, uv.y);
          col += vec3(0.72, 0.98, 1.0) * (max(0.0, ringL) * 0.25 + glowL * 0.20) * uJetLeft;
        }
        if (uJetRight > 0.03) {
          float dR = distance(uv, vec2(0.825, 0.02));
          float ringR = sin(dR * 30.0 - uTime * 13.5) * exp(-dR * 2.9);
          float glowR = exp(-pow((uv.x - 0.825) * 4.0, 2.0)) * smoothstep(0.88, 0.0, uv.y);
          col += vec3(0.72, 0.98, 1.0) * (max(0.0, ringR) * 0.25 + glowR * 0.20) * uJetRight;
        }

        // Subtle thick acrylic side-wall optical tint framing left & right edges
        float rimX = smoothstep(0.12, 0.0, uv.x) + smoothstep(0.88, 1.0, uv.x);
        col += vec3(0.18, 0.64, 0.82) * rimX * 0.20;

        // Soft interior contact occlusion at bottom & corners so white pegs & rings pop cleanly
        float vigX = smoothstep(0.0, 0.18, uv.x) * smoothstep(1.0, 0.82, uv.x);
        float vigY = smoothstep(0.0, 0.15, uv.y);
        col *= 0.74 + 0.26 * (vigX * vigY);

        // Micro specular sparkle floating near upper water layer
        float sp = pow(max(0.0, sin(uv.x * 54.0 + uTime * 0.85) * sin(uv.y * 60.0 - uTime * 1.1)), 19.0);
        col += vec3(1.0) * sp * 0.12 * uv.y;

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
      uniform float uTime;
      uniform float uJetLeft;
      uniform float uJetRight;

      void main() {
        vUv = uv;
        vec3 pos = position;
        float energy = 0.042 + (uJetLeft + uJetRight) * 0.17;
        float leftDist = abs(uv.x - 0.175);
        float rightDist = abs(uv.x - 0.825);
        float w = sin(pos.x * 2.4 + uTime * 2.8) * 0.044
                + sin(pos.x * 5.8 - uTime * 4.6 + pos.z * 3.1) * energy * 0.45
                + sin(leftDist * 20.0 - uTime * 15.0) * uJetLeft * exp(-leftDist * 3.0) * 0.115
                + sin(rightDist * 20.0 - uTime * 15.0) * uJetRight * exp(-rightDist * 3.0) * 0.115;
        pos.y += w;
        vWave = w;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision mediump float;
      varying vec2 vUv;
      varying float vWave;

      void main() {
        // Pronounced realistic curved glass-water meniscus line
        float meniscus = smoothstep(0.22, 0.0, vUv.y) + smoothstep(0.78, 1.0, vUv.y);
        float foam = smoothstep(0.022, 0.11, abs(vWave)) * 0.82 + meniscus * 0.62;
        vec3 base = mix(vec3(0.32, 0.82, 0.96), vec3(0.98, 1.0, 1.0), clamp(foam, 0.0, 0.94));
        float alpha = 0.56 + clamp(foam * 0.34, 0.0, 0.40);
        gl_FragColor = vec4(base, alpha);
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
        float coneHalfWidth = mix(0.22, 0.94, pow(vUv.y, 0.66));
        float distX = abs(vUv.x * 2.0 - 1.0) / coneHalfWidth;
        float horiz = smoothstep(1.0, 0.10, distX);
        float vert = smoothstep(0.0, 0.06, vUv.y) * smoothstep(1.0, 0.12, vUv.y);
        float streaks = 0.58 + 0.42 * sin(vUv.y * 32.0 - uTime * 21.0 + sin(vUv.x * 14.0));
        float bands = pow(max(0.0, sin(vUv.y * 16.0 - uTime * 15.5)), 6.0) * 0.72;
        float alpha = horiz * vert * (0.44 * streaks + bands) * min(1.0, uPower * 1.2) * 0.60;
        vec3 col = mix(vec3(0.54, 0.94, 1.0), vec3(1.0), bands);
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
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision mediump float;
      varying vec2 vUv;
      void main() {
        // Soft natural studio softbox sheen that leaves ring colors crisp & unobstructed
        float diag1 = smoothstep(0.11, 0.0, abs((vUv.x * 0.84 + vUv.y * 0.54) - 0.36));
        float diag2 = smoothstep(0.028, 0.0, abs((vUv.x * 0.84 + vUv.y * 0.54) - 0.50));
        // Subtle acrylic thickness refraction bevel at inner edges
        float bevelL = smoothstep(0.055, 0.0, vUv.x) * 0.16;
        float bevelR = smoothstep(0.945, 1.0, vUv.x) * 0.13;
        float bevelT = smoothstep(0.955, 1.0, vUv.y) * 0.17;
        float bevelB = smoothstep(0.045, 0.0, vUv.y) * 0.10;
        float alpha = diag1 * 0.06 + diag2 * 0.055 + bevelL + bevelR + bevelT + bevelB;
        vec3 tint = mix(vec3(1.0), vec3(0.78, 0.95, 1.0), smoothstep(0.0, 1.0, bevelL + bevelR + bevelT));
        gl_FragColor = vec4(tint, clamp(alpha, 0.0, 0.30));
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
  ctx.fillStyle = '#3d3d3d'; // satin-gloss ABS (~0.24 roughness) — prevents flat white blowout
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 900; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 0.7 + Math.random() * 3.8;
    const shade = 48 + Math.floor(Math.random() * 30);
    ctx.fillStyle = `rgba(${shade},${shade},${shade},0.18)`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = 'rgba(130,130,130,0.20)';
  for (let i = 0; i < 95; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const len = 6 + Math.random() * 26;
    const ang = Math.random() * Math.PI * 2;
    ctx.lineWidth = 0.5 + Math.random() * 0.7;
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
 * Satin-gloss molded ABS roughness map with faint parting seam for rings.
 */
export function createRingRoughnessMap(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#2f2f2f';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 240; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const shade = 36 + Math.floor(Math.random() * 24);
    ctx.fillStyle = `rgba(${shade},${shade},${shade},0.22)`;
    ctx.fillRect(x, y, 2 + Math.random() * 3, 1 + Math.random() * 2);
  }
  ctx.strokeStyle = 'rgba(105,105,105,0.26)';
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

export function createSoftShadowTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 3, 32, 32, 30);
  g.addColorStop(0, 'rgba(2, 28, 48, 0.54)');
  g.addColorStop(0.52, 'rgba(2, 28, 48, 0.22)');
  g.addColorStop(1, 'rgba(2, 28, 48, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

/**
 * Embossed vintage molded WATERFUL nameplate with crisp highlight & shadow.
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
  // Crisp engraved lower shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
  ctx.fillText('WATERFUL', w / 2, h / 2 + 4);
  // Crisp sunlit top highlight
  const grad = ctx.createLinearGradient(0, 18, 0, h - 22);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.68, '#f0faff');
  grad.addColorStop(1, '#c3e5f5');
  ctx.fillStyle = grad;
  ctx.fillText('WATERFUL', w / 2, h / 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
