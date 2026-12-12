import { describe, expect, it } from 'vitest';

import type { Annotation } from '@/lib/image-edit/contract';

import {
  EMPTY_INPUT_DRAFT,
  INPUT_IMAGE_MAX_BYTES,
  checkInputFile,
  draftAnnotations,
  draftInputs,
  inputBlocker,
  inputDraftReducer,
  showsImageCount,
  type InputDraft,
  type InputDraftAction,
} from './draft-state';

const point: Annotation = { kind: 'point', x: 0.5, y: 0.5, comment: 'red cup' };

function run(...actions: InputDraftAction[]): InputDraft {
  return actions.reduce(inputDraftReducer, EMPTY_INPUT_DRAFT);
}

function upload(key: string): InputDraftAction[] {
  return [
    { type: 'add-upload', key, previewUrl: `blob:${key}`, fileName: `${key}.png` },
    { type: 'upload-succeeded', key, id: `u-${key}`, url: `/api/uploads/u-${key}`, width: 10, height: 8 },
  ];
}

describe('input file checks', () => {
  it('accepts PNG, JPEG and WebP up to 25MB', () => {
    expect(checkInputFile({ name: 'a.png', type: 'image/png', size: 1 })).toBeNull();
    expect(checkInputFile({ name: 'a.jpg', type: '', size: 1 })).toBeNull();
    expect(checkInputFile({ name: 'a.webp', type: 'image/webp', size: INPUT_IMAGE_MAX_BYTES })).toBeNull();
  });

  it('names the file and reason for HEIC and oversized images', () => {
    expect(checkInputFile({ name: 'IMG.HEIC', type: 'image/heic', size: 1 })).toEqual({
      fileName: 'IMG.HEIC',
      reason: 'format',
    });
    expect(checkInputFile({ name: 'big.png', type: 'image/png', size: INPUT_IMAGE_MAX_BYTES + 1 })).toEqual({
      fileName: 'big.png',
      reason: 'size',
    });
  });
});

describe('input draft', () => {
  const numbers = (draft: InputDraft) => draft.images.map((image) => [image.key, image.number]);

  it('numbers images 1..N by their place in the prompt box', () => {
    expect(numbers(run(...upload('a')))).toEqual([['a', 1]]);
    expect(numbers(run(...upload('a'), ...upload('b')))).toEqual([['a', 1], ['b', 2]]);
  });

  it('renumbers the remaining images after a removal and appends new ones at N', () => {
    const draft = run(...upload('a'), ...upload('b'), { type: 'remove', key: 'a' }, ...upload('c'));
    expect(numbers(draft)).toEqual([['b', 1], ['c', 2]]);

    const middle = run(...upload('a'), ...upload('b'), ...upload('c'), { type: 'remove', key: 'b' });
    expect(numbers(middle)).toEqual([['a', 1], ['c', 2]]);
    expect(draftInputs(middle).map((input) => input.number)).toEqual([1, 2]);

    expect(numbers(run(...upload('a'), { type: 'remove', key: 'a' }, ...upload('b')))).toEqual([['b', 1]]);
  });

  it('closes the gap when a rejected upload card is removed', () => {
    const draft = run(
      ...upload('a'),
      { type: 'add-upload', key: 'big', previewUrl: 'blob:big', fileName: 'big.png' },
      ...upload('c'),
      { type: 'remove', key: 'big' },
    );
    expect(numbers(draft)).toEqual([['a', 1], ['c', 2]]);
  });

  it('keeps the main image role while its number follows its new place', () => {
    let draft = run(...upload('a'), ...upload('b'), ...upload('c'), { type: 'set-main', key: 'b' });
    draft = inputDraftReducer(draft, { type: 'set-annotations', annotations: [point] });

    const afterFirst = inputDraftReducer(draft, { type: 'remove', key: 'a' });
    expect(afterFirst.mainKey).toBe('b');
    expect(afterFirst.annotations).toEqual([point]);
    expect(draftInputs(afterFirst)).toEqual([
      { number: 1, role: 'main', source: 'uploaded', id: 'u-b' },
      { number: 2, role: 'reference', source: 'uploaded', id: 'u-c' },
    ]);

    // A main image at the end moves up as references before it leave.
    const last = run(...upload('a'), ...upload('b'), { type: 'set-main', key: 'b' }, { type: 'remove', key: 'a' });
    expect(draftInputs(last)).toEqual([{ number: 1, role: 'main', source: 'uploaded', id: 'u-b' }]);
  });

  it('keeps the main image in place and moves annotations only with it', () => {
    let draft = run(...upload('a'), ...upload('b'), { type: 'set-main', key: 'b' });
    draft = inputDraftReducer(draft, { type: 'set-annotations', annotations: [point] });
    expect(draft.images.map((image) => image.key)).toEqual(['a', 'b']);
    expect(draftInputs(draft)).toEqual([
      { number: 1, role: 'reference', source: 'uploaded', id: 'u-a' },
      { number: 2, role: 'main', source: 'uploaded', id: 'u-b' },
    ]);
    expect(draftAnnotations(draft)).toEqual({ version: 1, items: [point] });

    const switched = inputDraftReducer(draft, { type: 'set-main', key: 'a' });
    expect(switched.mainKey).toBe('a');
    expect(switched.annotations).toEqual([]);

    const removed = inputDraftReducer(draft, { type: 'remove', key: 'b' });
    expect(removed.mainKey).toBeNull();
    expect(draftAnnotations(removed)).toBeUndefined();
  });

  it('cannot make an image main before it has a server id', () => {
    const draft = run({ type: 'add-upload', key: 'a', previewUrl: 'blob:a', fileName: 'a.png' }, {
      type: 'set-main',
      key: 'a',
    });
    expect(draft.mainKey).toBeNull();
  });

  it('adds a generated image once and flashes the existing card on repeat', () => {
    const image = { id: 'img-1', url: '/api/images/img-1', width: 4, height: 4, sessionId: 's1' };
    const once = run({ type: 'add-generated', key: 'g1', image });
    const twice = inputDraftReducer(once, { type: 'add-generated', key: 'g2', image });
    expect(twice.images).toHaveLength(1);
    expect(twice.flash).toEqual({ key: 'g1', nonce: 1 });
    const thrice = inputDraftReducer(twice, { type: 'add-generated', key: 'g3', image });
    // An older highlight ending cannot clear a newer one.
    expect(inputDraftReducer(thrice, { type: 'clear-flash', nonce: 1 }).flash).toEqual({ key: 'g1', nonce: 2 });
    expect(inputDraftReducer(thrice, { type: 'clear-flash', nonce: 2 }).flash).toBeNull();
    expect(draftInputs(twice)).toEqual([
      { number: 1, role: 'reference', source: 'generated', id: 'img-1' },
    ]);
  });

  it('keeps the stored upload URL so the card survives its blob URL', () => {
    expect(run(...upload('a')).images[0]).toMatchObject({
      previewUrl: 'blob:a',
      storedUrl: '/api/uploads/u-a',
    });
  });

  it('swaps an image for a new version without changing its place, number or role', () => {
    const middle = inputDraftReducer(
      run(...upload('a'), ...upload('b'), ...upload('c'), { type: 'set-main', key: 'b' }),
      {
        type: 'replace-image',
        key: 'b',
        image: { id: 'img-8', url: '/api/images/img-8', width: 2, height: 2, source: 'generated' },
      },
    );
    expect(draftInputs(middle).map((input) => [input.number, input.role, input.id])).toEqual([
      [1, 'reference', 'u-a'],
      [2, 'main', 'img-8'],
      [3, 'reference', 'u-c'],
    ]);

    let draft = run(...upload('a'), { type: 'set-main', key: 'a' });
    draft = inputDraftReducer(draft, {
      type: 'replace-image',
      key: 'a',
      image: { id: 'img-9', url: '/api/images/img-9', width: 2, height: 2, source: 'generated' },
    });
    expect(draftInputs(draft)).toEqual([{ number: 1, role: 'main', source: 'generated', id: 'img-9' }]);

    // Switching back to the uploaded original keeps its upload source.
    draft = inputDraftReducer(draft, {
      type: 'replace-image',
      key: 'a',
      image: { id: 'u-a', url: '/api/uploads/u-a', width: 10, height: 8, source: 'uploaded' },
    });
    expect(draftInputs(draft)).toEqual([{ number: 1, role: 'main', source: 'uploaded', id: 'u-a' }]);
    expect(draft.images[0]?.previewUrl).toBe('/api/uploads/u-a');
  });

  it('marks the card the server rejected by its stored image id', () => {
    const draft = run(...upload('a'), ...upload('b'), { type: 'mark-unavailable', imageId: 'u-b' });
    expect(draft.images.map((image) => image.status)).toEqual(['ready', 'unavailable']);
    expect(inputBlocker(draft, 4)).toEqual({ reason: 'failed' });

    // Removed and renumbered while the request was out: the same card is still found.
    const moved = run(
      ...upload('a'),
      ...upload('b'),
      { type: 'remove', key: 'a' },
      { type: 'mark-unavailable', imageId: 'u-b' },
    );
    expect(moved.images.map((image) => [image.number, image.status])).toEqual([[1, 'unavailable']]);
  });

  it('explains why image-to-image cannot run yet', () => {
    expect(inputBlocker(EMPTY_INPUT_DRAFT, 4)).toEqual({ reason: 'empty' });
    expect(inputBlocker(run({ type: 'add-upload', key: 'a', previewUrl: '', fileName: 'a' }), 4)).toEqual({
      reason: 'uploading',
    });
    expect(inputBlocker(run(...upload('a'), { type: 'upload-failed', key: 'a' }), 4)).toEqual({ reason: 'failed' });
    expect(inputBlocker(run(...upload('a'), ...upload('b')), 1)).toEqual({ reason: 'too-many', max: 1 });
    expect(inputBlocker(run(...upload('a')), 1)).toBeNull();
  });

  it('shows the image count only near the model limit', () => {
    expect(showsImageCount(2, 16)).toBe(false);
    expect(showsImageCount(15, 16)).toBe(true);
    expect(showsImageCount(5, 4)).toBe(true);
    expect(showsImageCount(1, 0)).toBe(false);
  });
});
