import { describe, expect, it } from 'vitest';

import { inputViewerActions } from './input-image-viewer';

describe('input image viewer actions', () => {
  it('offers set main, edit and remove on a reference image', () => {
    expect(inputViewerActions('ready', false)).toEqual(['set-main', 'edit', 'remove']);
  });

  it('offers unset main instead of set main on the main image, with no clear-annotations action', () => {
    expect(inputViewerActions('ready', true)).toEqual(['unset-main', 'edit', 'remove']);
  });

  it('only lets unfinished or unusable images be retried or removed', () => {
    expect(inputViewerActions('failed', false)).toEqual(['retry', 'remove']);
    expect(inputViewerActions('uploading', false)).toEqual(['remove']);
    expect(inputViewerActions('unavailable', true)).toEqual(['remove']);
  });
});
