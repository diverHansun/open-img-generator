type Semaphore = { inUse: number; limit: number };
const shared = globalThis as typeof globalThis & { mediaInputSemaphore?: Semaphore };

export function tryAcquire(): (() => void) | null {
  if (!shared.mediaInputSemaphore) {
    const configured = Number(process.env.MEDIA_INPUT_MAX_CONCURRENCY);
    shared.mediaInputSemaphore = {
      inUse: 0,
      limit: Number.isSafeInteger(configured) && configured > 0 ? configured : 4,
    };
  }
  const semaphore = shared.mediaInputSemaphore;
  if (semaphore.inUse >= semaphore.limit) return null;
  semaphore.inUse++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    semaphore.inUse--;
  };
}
