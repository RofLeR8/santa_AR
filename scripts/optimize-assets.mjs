/**
 * Reproducible pipeline for the 3D Santa asset.
 *
 * Source: "Santa Claus Rigged" by Grab3D — CC0 1.0 Universal (public domain).
 *   https://grab3d.com/dl/santa-claus-rigged/santa-claus-rigged.glb
 *
 * The raw model is ~13 MB / ~300k triangles. We simplify the mesh, quantize
 * attributes, compress with meshoptimizer and convert textures to WebP, which
 * brings it down to ~1.85 MB — light enough for mobile browsers while keeping
 * the rig (23 bones) and both animation clips (`walk`, `run`).
 *
 * Usage:
 *   npx @gltf-transform/cli optimize input.glb public/models/santa.glb \
 *     --compress meshopt --texture-compress webp --texture-size 2048 \
 *     --simplify true --simplify-ratio 0.5 --simplify-error 0.002 \
 *     --flatten false --join false --palette false
 *
 * This script wraps the same command with `npx` and verifies the result.
 */
import { execFileSync } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const input = process.argv[2];
const output = process.argv[3] ?? resolve(root, 'public/models/santa.glb');

if (!input) {
  console.error('Usage: node scripts/optimize-assets.mjs <input.glb> [output.glb]');
  console.error('Download the CC0 source model from https://grab3d.com/dl/santa-claus-rigged/santa-claus-rigged.glb');
  process.exit(1);
}

execFileSync(
  'npx',
  [
    '--yes',
    '@gltf-transform/cli',
    'optimize',
    resolve(input),
    resolve(output),
    '--compress',
    'meshopt',
    '--texture-compress',
    'webp',
    '--texture-size',
    '2048',
    '--simplify',
    'true',
    '--simplify-ratio',
    '0.5',
    '--simplify-error',
    '0.002',
    '--flatten',
    'false',
    '--join',
    'false',
    '--palette',
    'false',
  ],
  { stdio: 'inherit' },
);

const info = await stat(output);
console.log(`Optimized model written to ${output} (${(info.size / 1024 / 1024).toFixed(2)} MB)`);
