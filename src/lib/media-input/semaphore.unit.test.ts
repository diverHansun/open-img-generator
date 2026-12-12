import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const shared = globalThis as typeof globalThis & { mediaInputSemaphore?: unknown };
beforeEach(() => { delete shared.mediaInputSemaphore; });
afterEach(() => {
  delete shared.mediaInputSemaphore;
  vi.unstubAllEnvs();
});

it('shares two slots across independent module loads and releases each slot once', async () => {
  vi.stubEnv('MEDIA_INPUT_MAX_CONCURRENCY', '2');
  const first = await import('./semaphore');
  const release = first.tryAcquire()!;
  vi.resetModules();
  const second = await import('./semaphore');
  const other = second.tryAcquire()!;
  expect(first.tryAcquire()).toBeNull();
  expect(second.tryAcquire()).toBeNull();
  release();
  release();
  const replacement = first.tryAcquire();
  expect(replacement).toBeTypeOf('function');
  expect(second.tryAcquire()).toBeNull();
  replacement!();
  other();
});

it.each([undefined, '0', 'bad'])('defaults to four slots for configuration %s', async value => {
  vi.stubEnv('MEDIA_INPUT_MAX_CONCURRENCY', value);
  const { tryAcquire } = await import('./semaphore');
  const releases = Array.from({ length: 4 }, tryAcquire);
  expect(tryAcquire()).toBeNull();
  for (const release of releases) release!();
});
