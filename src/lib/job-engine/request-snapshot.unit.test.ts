import { describe, expect, it } from 'vitest';

import {
  REQUEST_SNAPSHOT_VERSION,
  createRequestSnapshot,
  parseRequestSnapshot,
} from './request-snapshot';

describe('generation request snapshots', () => {
  it('round-trips only normalized provider input', () => {
    const snapshot = createRequestSnapshot({
      prompt: 'A quiet reading room',
      mode: 'text-to-image',
      count: 1,
      providerOptions: { style: 'watercolor', steps: 28 },
    });

    expect(JSON.parse(snapshot)).toEqual({
      prompt: 'A quiet reading room',
      mode: 'text-to-image',
      count: 1,
      providerOptions: { steps: 28, style: 'watercolor' },
    });
    expect(parseRequestSnapshot(snapshot, REQUEST_SNAPSHOT_VERSION)).toEqual({
      prompt: 'A quiet reading room',
      mode: 'text-to-image',
      count: 1,
      providerOptions: { steps: 28, style: 'watercolor' },
    });
  });

  it('keeps the requested quality tier', () => {
    const snapshot = createRequestSnapshot({ prompt: 'A cat', quality: 'xhigh' });
    expect(parseRequestSnapshot(snapshot, REQUEST_SNAPSHOT_VERSION)).toEqual({
      prompt: 'A cat',
      quality: 'xhigh',
    });
  });

  it('rejects an unknown snapshot version or unsafe values', () => {
    const snapshot = createRequestSnapshot({ prompt: 'A cat' });
    expect(() => parseRequestSnapshot(snapshot, 999)).toThrow('snapshot');
    expect(() =>
      createRequestSnapshot({
        prompt: 'A cat',
        providerOptions: { nested: { value: new Date() } },
      }),
    ).toThrow('snapshot');
  });
});

it('parses v1 paid reference requests without dispatch policy, and strictly bounds v2 references', () => {
  const legacy = { prompt: 'p', count: 2, referenceImages: ['data:image/png;base64,abc'] };
  expect(parseRequestSnapshot(JSON.stringify(legacy), 1)).toEqual(legacy);
  expect(() => parseRequestSnapshot(JSON.stringify(legacy), 2)).toThrow('snapshot');
  const input = { number: 1, role: 'reference', source: 'uploaded', id: 'u' };
  const base = { prompt: 'p', mode: 'image-to-image', inputs: [input] };
  expect(parseRequestSnapshot(JSON.stringify(base), 2)).toEqual(base);
  for (const patch of [
    { roleNote: true }, { inputImages: [] }, { inputs: [{ ...input, bytes: 'secret' }] },
    { inputs: [{ ...input, role: 'other' }] }, { inputs: [{ ...input, source: 'other' }] },
    { inputs: Array.from({length: 65}, (_, i) => ({ ...input, id: String(i), number: i+1 })) },
  ]) expect(() => parseRequestSnapshot(JSON.stringify({ ...base, ...patch }), 2)).toThrow('snapshot');
});
