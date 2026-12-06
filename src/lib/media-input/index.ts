import fs from 'node:fs/promises';
import type { ImageInputLimits, InputImage } from '../providers/types';
import { getRuntimePaths } from '../runtime-paths';
import { resolveStorageRelativePath } from '../storage/relative-path';
import { fitInputImage } from './fit';

type FailureKind = 'unavailable' | 'transient' | 'invalid';
type PrepareResult =
  | { ok: true; images: InputImage[] }
  | { ok: false; kind: FailureKind; inputNumber: number };

function classifyError(error: unknown): FailureKind {
  if (error instanceof DOMException && error.name === 'TimeoutError') return 'transient';
  const code = (error as NodeJS.ErrnoException | null)?.code;
  switch (code) {
    case 'ENOENT': case 'ENOTDIR': return 'unavailable';
    case 'EMFILE': case 'ENFILE': case 'EBUSY': case 'EAGAIN': case 'EIO': return 'transient';
    default: return 'invalid';
  }
}

export async function prepareInputImages(
  inputs: readonly { number: number; storagePath: string }[],
  limits: ImageInputLimits,
  { timeoutMs = 120_000 } = {},
): Promise<PrepareResult> {
  if (!inputs.length) return { ok: true, images: [] };
  const controller = new AbortController();
  const deadline = performance.now() + timeoutMs;
  let inputNumber = inputs[0].number;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new DOMException('Image preparation timed out', 'TimeoutError');
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });

  async function prepare(): Promise<PrepareResult> {
    const images: InputImage[] = [];
    const { storageRoot } = getRuntimePaths();
    for (const input of inputs) {
      controller.signal.throwIfAborted();
      inputNumber = input.number;
      const file = resolveStorageRelativePath(storageRoot, input.storagePath);
      if (!file) return { ok: false, kind: 'invalid', inputNumber };
      const bytes = await fs.readFile(file, { signal: controller.signal });
      images.push(await fitInputImage(bytes, limits, inputs.length, deadline));
      if (performance.now() >= deadline) return { ok: false, kind: 'transient', inputNumber };
    }
    return { ok: true, images };
  }
  try {
    return await Promise.race([prepare(), timeout]);
  } catch (error) {
    return { ok: false, kind: controller.signal.aborted ? 'transient' : classifyError(error), inputNumber };
  } finally {
    clearTimeout(timer);
  }
}
