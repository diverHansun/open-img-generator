import { lookupInputFile, unavailableInput, type DbClient } from '../db';
import { getRuntimePaths } from '../runtime-paths';
import { resolveStorageRelativePath } from '../storage/relative-path';
import type { GenerationInput } from './types';

export function resolveInputFiles(inputs: readonly GenerationInput[], sessionId: string, client: DbClient) {
  return inputs.map(input => {
    const file = lookupInputFile(input, sessionId, client);
    if (!file) throw unavailableInput(input.number);
    return { ...file, number: input.number };
  });
}

export async function mainDimensions(inputs: GenerationInput[], sessionId: string, client: DbClient) {
  const main = inputs[0];
  if (main?.role !== 'main') return;
  const [file] = resolveInputFiles([main], sessionId, client);
  if (file.width && file.height) return { width: file.width, height: file.height };
  const path = resolveStorageRelativePath(getRuntimePaths().storageRoot, file.storagePath);
  if (!path) throw unavailableInput(main.number);
  try {
    const { default: sharp } = await import('sharp');
    return (await sharp(path).metadata()).autoOrient;
  } catch {
    throw unavailableInput(main.number);
  }
}

export function closestAspectRatio(main: { width: number; height: number } | undefined, ratios: string[]) {
  if (!main) return;
  let best: string | undefined;
  let distance = Infinity;
  for (const ratio of ratios) {
    const [w, h] = ratio.split(':').map(Number);
    const candidate = Math.abs(Math.log(main.width / main.height) - Math.log(w / h));
    if (candidate < distance - Number.EPSILON) {
      best = ratio;
      distance = candidate;
    }
  }
  return best;
}
