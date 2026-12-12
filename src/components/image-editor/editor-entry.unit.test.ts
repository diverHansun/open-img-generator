import { describe, expect, it } from 'vitest';

import { EMPTY_INPUT_DRAFT, type DraftImage, type InputDraft } from '@/components/input-draft/draft-state';
import type { ProviderInfo } from '@/lib/web-client';

import { editorEntryFor, editorSetupFor, resultElsewhere } from './editor-entry';

const card = (key: string, number: number, patch: Partial<DraftImage> = {}): DraftImage => ({
  key, number, source: 'uploaded', id: 'u-' + key, status: 'ready', previewUrl: 'blob:' + key,
  storedUrl: '/api/uploads/u-' + key, width: 10, height: 8, ...patch,
});
const mark = { kind: 'point' as const, x: 0.5, y: 0.5, comment: 'c' };
const draft: InputDraft = {
  ...EMPTY_INPUT_DRAFT,
  images: [card('a', 1), card('b', 2), card('c', 3, { status: 'uploading', id: null })],
  mainKey: 'b',
  annotations: [mark],
};

describe('editor entries', () => {
  it('opens entry B on the main card with its stored URL and draft annotations', () => {
    expect(editorEntryFor({ entry: 'draft', imageKey: 'b', sessionId: 's1' }, draft)).toEqual({
      kind: 'draft',
      imageKey: 'b',
      number: 2,
      sessionId: 's1',
      before: { id: 'u-b', url: '/api/uploads/u-b', width: 10, height: 8, source: 'uploaded' },
      annotations: [mark],
    });
  });

  it('brings no annotations for a card that is not the main image, and refuses unfinished uploads', () => {
    expect(editorEntryFor({ entry: 'draft', imageKey: 'a', sessionId: 's1' }, draft)).toMatchObject({ annotations: [] });
    expect(editorEntryFor({ entry: 'draft', imageKey: 'c', sessionId: 's1' }, draft)).toBeNull();
    expect(editorEntryFor({ entry: 'draft', imageKey: 'gone', sessionId: 's1' }, draft)).toBeNull();
  });

  it('opens entry A on a generated image in that image session', () => {
    expect(editorEntryFor({
      entry: 'generated',
      sessionId: 's9',
      image: { id: 'img', url: '/api/images/img', width: 4, height: 3, sessionId: 's9' },
    }, draft)).toEqual({
      kind: 'generated',
      sessionId: 's9',
      before: { id: 'img', url: '/api/images/img', width: 4, height: 3, source: 'generated' },
    });
  });

  it('starts from the remembered settings and the image-to-image models still enabled', () => {
    const providers: ProviderInfo[] = [{
      id: 'openai',
      displayName: 'OpenAI',
      models: [{
        providerId: 'openai', model: 'gpt-image-2.6-sunburst', displayName: 'Sunburst',
        modes: ['text-to-image', 'image-to-image'], imageInput: { maxImages: 16, regionControl: 'markup' },
        maxCount: 4, supportedSizes: [], supportedAspectRatios: ['1:1'], supportsNegativePrompt: false,
        supportsSeed: false, protocol: 'sync', defaultSize: '1024x1024',
      }],
    }];
    const stored = JSON.stringify({
      selectedKeys: [], imageSelectedKeys: ['retired:model'], aspectRatio: '', count: 2,
      seed: '', negativePrompt: '', quality: 'high', roleNote: false, imageAspectRatio: '3:2',
    });
    expect(editorSetupFor(providers, [], stored, null)).toMatchObject({
      modelKeys: ['openai:gpt-image-2.6-sunburst'],
      count: 2,
      quality: 'high',
      roleNote: false,
      // Entry B keeps Generate's image-to-image ratio; entry A ignores it and follows its image.
      imageAspectRatio: '3:2',
    });
    expect(editorSetupFor([], [], null, null)).toMatchObject({ modelKeys: [], roleNote: true });
  });

  it('points entry A results to their own session only when Generate shows another one', () => {
    const entryA = editorEntryFor({ entry: 'generated', sessionId: 's9', image: { id: 'i', url: '/i', width: 1, height: 1 } }, draft)!;
    const entryB = editorEntryFor({ entry: 'draft', imageKey: 'b', sessionId: 's1' }, draft)!;
    const result = { generationIds: ['g1', 'g2'] };
    expect(resultElsewhere(entryA, result, 's1')).toEqual({ sessionId: 's9', generationId: 'g2' });
    expect(resultElsewhere(entryA, result, 's9')).toBeNull();
    expect(resultElsewhere(entryA, { generationIds: [] }, 's1')).toBeNull();
    expect(resultElsewhere(entryB, result, 'other')).toBeNull();
  });
});
