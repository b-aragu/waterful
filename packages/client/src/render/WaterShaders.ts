import * as THREE from 'three';

/**
 * Mobile-friendly custom GLSL shaders & procedural surface textures for the
 * physical handheld Waterful toy chamber:
 * 1. Dual-layer underwater caustics + depth absorption + nozzle pressure waves
 * 2. Dynamic water surface meniscus wave driven by live jet pressure
 * 3. Pressurized ascending water jet plumes
 * 4. Expanding translucent pressure shockwave rings
 * 5. Front acrylic faceplate Fresnel sheen
 * 6. Procedural plastic micro-grain & hairline scratch roughness maps
 */

export function createCausticsMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uJetLeft: { value: 0 },
      uJetRight: { value: 0 },
      uTopColor: { value: new THREE.Color('#d2f8ff') },
      uMidColor: { value: new THREE.Color('#2ea9d6') },
      uBottomColor: { value: new THREE.Color('#094a73') },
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
        // Rich optical depth absorption gradient
        vec3 col = mix(uBottomColor, uMidColor, smoothstep(0.0, 0.58, uv.y));
        col = mix(col, uTopColor, smoothstep(0.56, 1.0, uv.y));

        // Soft top light pool entering through the acrylic lid
        float lidGlow = exp(-pow((uv.x - 0.5) * 2.0, 2.0)) * smoothstep(0.52, 1.0, uv.y);
        col += vec3(0.65, 0.96, 1.0) * lidGlow * 0.24;

        // Animated diagonal god rays inside the water tank
        float sc = uv.x * 5.8 + uv.y * 1.5;
        float rays = pow(0.5 + 0.5 * sin(sc + uTime * 0.5), 4.0) * 0.58
                   + pow(0.5 + 0.5 * sin(sc * 1.8 - uTime * 0.34 + 1.2), 5.0) * 0.42;
        col += vec3(0.76, 0.97, 1.0) * rays * smoothstep(0.08, 0.96, uv.y) * 0.22;

        // Dual-layer refracted caustic interference ribbons
        vec2 p1 = uv * vec2(4.6, 5.8);
        float cA = sin(p1.x * 2.3 + sin(p1.y * 1.9 + uTime * 1.15) * 1.35 + uTime * 0.45);
        float cB = cos(p1.y * 2.7 - sin(p1.x * 2.0 - uTime * 0.92) * 1.25 - uTime * 0.32);
        float net1 = smoothstep(0.52, 0.98, 0.5 + 0.5 * cA * cB);

        vec2 p2 = uv * vec2(6.8, 8.0) + vec2(1.7, -0.9);
        float cC = sin(p2.x * 1.9 - sin(p2.y * 2.2 - uTime * 0.8) * 1.1);
        float cD = cos(p2.y * 2.1 + sin(p2.x * 1.7 + uTime * 0.7) * 1.1);
        float net2 = smoothstep(0.66, 0.99, 0.5 + 0.5 * cC * cD);

        float jetBoost = (uJetLeft * exp(-pow((uv.x - 0.175) * 4.2, 2.0)) +
                          uJetRight * exp(-pow((uv.x - 0.825) * 4.2, 2.0)));
        col += vec3(0.84, 0.99, 1.0) * (net1 * 0.15 + net2 * 0.11) * (0.65 + 0.55 * uv.y + jetBoost * 0.65);

        // Luminous pressure uplight cones reacting directly to jets
        if (uJetLeft > 0.03) {
          float dL = distance(uv, vec2(0.175, 0.02));
          float ringL = sin(dL * 28.0 - uTime * 13.0) * exp(-dL * 2.8);
          float glowL = exp(-pow((uv.x - 0.175) * 4.0, 2.0)) * smoothstep(0.85, 0.0, uv.y);
          col += vec3(0.70, 0.98, 1.0) * (max(0.0, ringL) * 0.26 + glowL * 0.18) * uJetLeft;
        }
        if (uJetRight > 0.03) {
          float dR = distance(uv, vec2(0.825, 0.02));
          float ringR = sin(dR * 28.0 - uTime * 13.0) * exp(-dR * 2.8);
          float glowR = exp(-pow((uv.x - 0.825) * 4.0, 2.0)) * smoothstep(0.85, 0.0, uv.y);
          col += vec3(0.70, 0.98, 1.0) * (max(0.0, ringR) * 0.26 + glowR * 0.18) * uJetRight;
        }

        // Crisp water-wall refraction rim around interior edges
        float rimX = smoothstep(0.14, 0.0, uv.x) + smoothstep(0.86, 1.0, uv.x);
        col += vec3(0.22, 0.68, 0.84) * rimX * 0.18;

        // Soft bottom/side depth darkening so white pegs & bright rings pop sharply
        float vigX = smoothstep(0.0, 0.16, uv.x) * smoothstep(1.0, 0.84, uv.x);
        float vigY = smoothstep(0.0, 0.13, uv.y);
        col *= 0.78 + 0.22 * (vigX * vigY);

        // Delicate underwater specular sparkle
        float sp = pow(max(0.0, sin(uv.x * 52.0 + uTime * 0.9) * sin(uv.y * 58.0 - uTime * 1.15)), 18.0);
        col += vec3(1.0) * sp * 0.14 * uv.y;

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
        float energy = 0.045 + (uJetLeft + uJetRight) * 0.16;
        float leftDist = abs(uv.x - 0.175);
        float rightDist = abs(uv.x - 0.825);
        float w = sin(pos.x * 2.3 + uTime * 3.0) * 0.048
                + sin(pos.x * 5.6 - uTime * 4.8 + pos.z * 3.2) * energy * 0.45
                + sin(leftDist * 19.0 - uTime * 15.0) * uJetLeft * exp(-leftDist * 3.0) * 0.11
                + sin(rightDist * 19.0 - uTime * 15.0) * uJetRight * exp(-rightDist * 3.0) * 0.11;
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
        // Curved meniscus edge highlight against the acrylic front/back wall
        float meniscus = smoothstep(0.18, 0.0, vUv.y) + smoothstep(0.82, 1.0, vUv.y);
        float foam = smoothstep(0.025, 0.12, abs(vWave)) * 0.85 + meniscus * 0.48;
        vec3 base = mix(vec3(0.38, 0.86, 0.98), vec3(1.0, 1.0, 1.0), clamp(foam, 0.0, 0.92));
        float alpha = 0.52 + clamp(foam * 0.36, 0.0, 0.42);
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
        // Narrow focused nozzle neck expanding into a feathered upward pressure cone
        float coneHalfWidth = mix(0.24, 0.95, pow(vUv.y, 0.65));
        float distX = abs(vUv.x * 2.0 - 1.0) / coneHalfWidth;
        float horiz = smoothstep(1.0, 0.12, distX);
        float vert = smoothstep(0.0, 0.06, vUv.y) * smoothstep(1.0, 0.10, vUv.y);
        float streaks = 0.6 + 0.4 * sin(vUv.y * 30.0 - uTime * 20.0 + sin(vUv.x * 14.0));
        float bands = pow(max(0.0, sin(vUv.y * 15.0 - uTime * 15.0)), 6.0) * 0.72;
        float alpha = horiz * vert * (0.42 * streaks + bands) * min(1.0, uPower * 1.2) * 0.62;
        vec3 col = mix(vec3(0.55, 0.94, 1.0), vec3(1.0), bands);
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
        // Two crisp diagonal specular studio softbox reflections
        float diag1 = smoothstep(0.14, 0.0, abs((vUv.x * 0.85 + vUv.y * 0.55) - 0.44));
        float diag2 = smoothstep(0.038, 0.0, abs((vUv.x * 0.85 + vUv.y * 0.55) - 0.62));
        // Subtle vertical acrylic refraction bevel highlight along left/right frame edges
        float bevelL = smoothstep(0.065, 0.0, vUv.x) * 0.15;
        float bevelR = smoothstep(0.935, 1.0, vUv.x) * 0.12;
        float bevelT = smoothstep(0.955, 1.0, vUv.y) * 0.16;
        float bevelB = smoothstep(0.045, 0.0, vUv.y) * 0.10;
        float alpha = diag1 * 0.075 + diag2 * 0.065 + bevelL + bevelR + bevelT + bevelB;
        vec3 tint = mix(vec3(1.0), vec3(0.82, 0.96, 1.0), smoothstep(0.0, 1.0, bevelL + bevelR));
        gl_FragColor = vec4(tint, clamp(alpha, 0.0, 0.34));
      }
    `,
  });
}

/**
 * Generates a subtle procedural micro-scratch & injection-molded plastic grain
 * roughness map for the outer handheld toy casing.
 */
export function createPlasticRoughnessMap(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#303030'; // glossy base (~0.19 roughness)
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 650; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 0.8 + Math.random() * 4.5;
    const shade = 38 + Math.floor(Math.random() * 28);
    ctx.fillStyle = `rgba(${shade},${shade},${shade},0.15)`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = 'rgba(135,135,135,0.22)';
  for (let i = 0; i < 75; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const len = 8 + Math.random() * 28;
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
 * Subtle glossy molded-plastic roughness map for individual toss rings.
 */
export function createRingRoughnessMap(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#262626';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 200; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const shade = 30 + Math.floor(Math.random() * 22);
    ctx.fillStyle = `rgba(${shade},${shade},${shade},0.22)`;
    ctx.fillRect(x, y, 2 + Math.random() * 4, 1 + Math.random() * 2);
  }
  // Tiny molding seam micro-highlight
  ctx.strokeStyle = 'rgba(95,95,95,0.25)';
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
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  g.addColorStop(0, 'rgba(2, 32, 54, 0.58)');
  g.addColorStop(0.55, 'rgba(2, 32, 54, 0.24)');
  g.addColorStop(1, 'rgba(2, 32, 54, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

/**
 * Embossed retro WATERFUL top bezel logo with crisp drop-shadow & subtitle.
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
  ctx.font = '900 62px "M PLUS Rounded 1c", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(0, 0, 0, 0.26)';
  ctx.fillText('WATERFUL', w / 2, h / 2 + 4);
  const grad = ctx.createLinearGradient(0, 14, 0, h - 18);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.65, '#f2fbff');
  grad.addColorStop(1, '#cdecf7');
  ctx.fillStyle = grad;
  ctx.fillText('WATERFUL', w / 2, h / 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
