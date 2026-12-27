import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';

export type AtlasBackdropMode = 'atlas-splat' | 'atlas-mesh';

export interface AtlasTelemetry {
  mode: AtlasBackdropMode;
  loaded: boolean;
  loadMs: number;
  error: string | null;
}

/**
 * EXPERIMENTAL World Labs Atlas Backdrop (isolated on feat/atlas-underwater-poc).
 * Supports both:
 *  - 'atlas-splat': Gaussian Splatting (.spz, 2M splats) via @sparkjsdev/spark
 *  - 'atlas-mesh' : Textured GLB mesh (641k faces, 2048px atlas) via GLTFLoader
 *
 * Strictly decorative — zero interaction with Rapier physics or Colyseus networking.
 */
export class AtlasBackdrop3D {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly mode: AtlasBackdropMode;

  private basePos = new THREE.Vector3(0, 30.1236, 0);
  private baseQuat = new THREE.Quaternion(-0.170661, 0.020345, 0.116611, 0.978194);
  private rightAxis = new THREE.Vector3(1, 0, 0);
  private upAxis = new THREE.Vector3(0, 1, 0);
  private swayX = 0;
  private swayY = 0;
  private curSwayX = 0;
  private curSwayY = 0;

  private loaded = false;
  private loadMs = 0;
  private error: string | null = null;
  private startMs = performance.now();
  private spark: SparkRenderer | null = null;
  private splatMesh: SplatMesh | null = null;

  constructor(mode: AtlasBackdropMode, renderer: THREE.WebGLRenderer) {
    this.mode = mode;
    this.scene.background = new THREE.Color('#0e526b');

    // Match posed intrinsics (1280x720, fy≈569.9 → vertical FOV ≈ 64.5°, use slightly tighter 54° to frame cove cleanly)
    this.camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.2, 300);
    this.camera.position.copy(this.basePos);
    this.camera.quaternion.copy(this.baseQuat);
    this.rightAxis.set(1, 0, 0).applyQuaternion(this.baseQuat).normalize();
    this.upAxis.set(0, 1, 0).applyQuaternion(this.baseQuat).normalize();

    if (mode === 'atlas-splat') {
      this.initSplat(renderer);
    } else {
      this.initMesh();
    }
  }

  private initSplat(renderer: THREE.WebGLRenderer): void {
    try {
      this.spark = new SparkRenderer({ renderer });
      this.scene.add(this.spark);
      this.splatMesh = new SplatMesh({ url: '/experimental/atlas/scene.spz' });
      this.scene.add(this.splatMesh);

      const maybePromise = (this.splatMesh as unknown as { initialized?: Promise<unknown> }).initialized;
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise
          .then(() => {
            this.loaded = true;
            this.loadMs = Math.round(performance.now() - this.startMs);
            console.log('[AtlasPoC] SPZ splats loaded in', this.loadMs, 'ms');
          })
          .catch((err) => {
            this.error = String(err);
            console.error('[AtlasPoC] SPZ load error:', err);
          });
      } else {
        this.loaded = true;
        this.loadMs = Math.round(performance.now() - this.startMs);
      }
    } catch (err) {
      this.error = String(err);
      console.error('[AtlasPoC] SparkRenderer init error:', err);
    }
  }

  private initMesh(): void {
    this.scene.fog = new THREE.FogExp2('#0e526b', 0.011);
    const hemi = new THREE.HemisphereLight('#d6f9ff', '#0c3f59', 1.45);
    this.scene.add(hemi);
    const ambient = new THREE.AmbientLight('#ffffff', 0.85);
    this.scene.add(ambient);

    const loader = new GLTFLoader();
    loader.load(
      '/experimental/atlas/scene.glb',
      (gltf) => {
        this.scene.add(gltf.scene);
        this.loaded = true;
        this.loadMs = Math.round(performance.now() - this.startMs);
        console.log('[AtlasPoC] GLB mesh loaded in', this.loadMs, 'ms');
      },
      undefined,
      (err) => {
        this.error = String(err);
        console.error('[AtlasPoC] GLB load error:', err);
      }
    );
  }

  setSway(nx: number, ny: number): void {
    this.swayX = Math.max(-1, Math.min(1, nx));
    this.swayY = Math.max(-1, Math.min(1, ny));
  }

  update(dt: number, aspect: number): void {
    this.camera.aspect = aspect;
    this.curSwayX += (this.swayX - this.curSwayX) * Math.min(1, dt * 3.0);
    this.curSwayY += (this.swayY - this.curSwayY) * Math.min(1, dt * 3.0);
    this.camera.position
      .copy(this.basePos)
      .addScaledVector(this.rightAxis, this.curSwayX * 1.1)
      .addScaledVector(this.upAxis, -this.curSwayY * 0.55);
    this.camera.quaternion.copy(this.baseQuat);
    this.camera.updateProjectionMatrix();
  }

  getTelemetry(): AtlasTelemetry {
    return {
      mode: this.mode,
      loaded: this.loaded,
      loadMs: this.loadMs,
      error: this.error,
    };
  }

  dispose(): void {
    if (this.splatMesh) {
      this.scene.remove(this.splatMesh);
      (this.splatMesh as unknown as { dispose?: () => void }).dispose?.();
    }
    if (this.spark) {
      this.scene.remove(this.spark);
    }
  }
}
