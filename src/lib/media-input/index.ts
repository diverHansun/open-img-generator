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

export const PREPARATION_TIMEOUT_MS = 120_000;

// One monotonic deadline covers the file reads, native work and its libuv queue time.
export async function withinPreparationDeadline<T>(deadline: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const remaining = deadline - performance.now();
  const expired = () => new DOMException('Image preparation timed out', 'TimeoutError');
  if (remaining <= 0) throw expired();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = expired();
      controller.abort(error);
      reject(error);
    }, remaining);
  });
  try {
    const result = await Promise.race([work(controller.signal), timeout]);
    if (performance.now() >= deadline) throw expired();
    return result;
  } finally {
    clearTimeout(timer);
  }
}

export async function prepareInputImages(
  inputs: readonly { number: number; storagePath: string }[],
  limits: ImageInputLimits,
  { timeoutMs = PREPARATION_TIMEOUT_MS, deadline = performance.now() + timeoutMs }: { timeoutMs?: number; deadline?: number } = {},
): Promise<PrepareResult> {
  if (!inputs.length) return { ok: true, images: [] };
  let inputNumber = inputs[0].number;

  async function prepare(signal: AbortSignal): Promise<PrepareResult> {
    const images: InputImage[] = [];
    const { storageRoot } = getRuntimePaths();
    for (const input of inputs) {
      signal.throwIfAborted();
      inputNumber = input.number;
      const file = resolveStorageRelativePath(storageRoot, input.storagePath);
      if (!file) return { ok: false, kind: 'invalid', inputNumber };
      const bytes = await fs.readFile(file, { signal });
      images.push(await fitInputImage(bytes, limits, inputs.length, deadline));
      if (performance.now() >= deadline) return { ok: false, kind: 'transient', inputNumber };
    }
    return { ok: true, images };
  }
  try {
    return await withinPreparationDeadline(deadline, prepare);
  } catch (error) {
    return { ok: false, kind: classifyError(error), inputNumber };
  }
}
