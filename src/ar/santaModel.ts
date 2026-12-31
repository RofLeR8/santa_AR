import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export const SANTA_MODEL_URL = `${import.meta.env.BASE_URL}models/santa.glb`;

let cached: Promise<GLTF> | null = null;

/**
 * Loads the optimized, rigged Santa GLB once and reuses it for the lifetime of
 * the page. The model is CC0 (Grab3D), compressed with meshoptimizer + WebP.
 */
export function loadSantaModel(): Promise<GLTF> {
  if (!cached) {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    cached = loader.loadAsync(SANTA_MODEL_URL).catch((error) => {
      // Allow a retry on the next attempt if the network hiccupped.
      cached = null;
      throw error;
    });
  }
  return cached;
}

/** Starts fetching the model early, without blocking the home screen. */
export function prefetchSantaModel(delayMs = 350): void {
  if (typeof window === 'undefined') return;
  const start = () => {
    loadSantaModel().catch(() => {
      // The engine will report a user-facing error if loading really fails.
    });
  };
  window.setTimeout(() => {
    if ('requestIdleCallback' in window) {
      (
        window as Window & {
          requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number;
        }
      ).requestIdleCallback(start, { timeout: 1800 });
    } else {
      start();
    }
  }, delayMs);
}
