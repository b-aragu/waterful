import RAPIER from '@dimforge/rapier3d-compat';

let initPromise: Promise<typeof RAPIER> | null = null;
let initialized = false;

/**
 * Safely initializes the Rapier 3D WASM runtime exactly once.
 * Works identically in Node.js (authoritative server) and Browser (client).
 */
export async function initRapier(): Promise<typeof RAPIER> {
  if (initialized) return RAPIER;
  if (!initPromise) {
    initPromise = RAPIER.init().then(() => {
      initialized = true;
      return RAPIER;
    });
  }
  return initPromise;
}

export function getRapier(): typeof RAPIER {
  if (!initialized) {
    throw new Error('Rapier has not been initialized. Call await initRapier() first.');
  }
  return RAPIER;
}

export { RAPIER };
