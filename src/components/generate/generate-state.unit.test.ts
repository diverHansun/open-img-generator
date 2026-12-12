import { describe, expect, it, vi } from 'vitest';

import type { GenerationView, ProviderInfo } from '@/lib/web-client';

import {
  buildAvailableModelTargets,
  clampGenerateCount,
  defaultImageModelKeys,
  resolveImageModelKeys,
  createInitialGenerateTaskState,
  generateTaskReducer,
  normalizeQuality,
  parseGenerateCountInput,
  qualityOptions,
  restoreGenerateConfiguration,
  restoreGenerateSession,
  lastSessionStorageKey,
  modelIdOfKey,
  normalizeResolution,
  retiredModelKeys,
  savedModelKeys,
  summarizeGeneration,
} from './generate-state';

describe('retired model selections', () => {
  const saved = JSON.stringify({
    selectedKeys: ['doubao:doubao-seedream-4-5-251128', 'fal:flux', 'zenmux:openai/gpt-image-1.5'],
    imageSelectedKeys: ['doubao:doubao-seedream-5-0-260128'],
    aspectRatio: '1:1',
    count: 1,
    seed: '',
    negativePrompt: '',
  });

  it('finds retired keys in old saved preferences and the live draft', () => {
    expect(savedModelKeys(saved)).toEqual([
      'doubao:doubao-seedream-4-5-251128',
      'fal:flux',
      'zenmux:openai/gpt-image-1.5',
      'doubao:doubao-seedream-5-0-260128',
    ]);
    expect(retiredModelKeys([...savedModelKeys(saved), 'fal:fal-ai/gpt-image-1.5', 'fal:flux', null])).toEqual([
      'doubao:doubao-seedream-4-5-251128',
      'zenmux:openai/gpt-image-1.5',
      'doubao:doubao-seedream-5-0-260128',
      'fal:fal-ai/gpt-image-1.5',
    ]);
    expect(modelIdOfKey('zenmux:openai/gpt-image-1.5')).toBe('openai/gpt-image-1.5');
    expect(savedModelKeys('not json')).toEqual([]);
    expect(savedModelKeys(null)).toEqual([]);
  });

  it('restores the active rest of the selection and never re-selects a retired model', () => {
    const models = buildAvailableModelTargets(providers, []);
    const restored = restoreGenerateConfiguration(saved, models);
    expect(restored.selectedKeys).toEqual(['fal:flux']);
    expect(restored.imageSelectedKeys).toEqual([]);

    // Only retired models were saved: nothing is picked, the user chooses again.
    const onlyRetired = restoreGenerateConfiguration(
      JSON.stringify({ ...JSON.parse(saved), selectedKeys: ['doubao:doubao-seedream-4-0-250828'] }),
      models,
    );
    expect(onlyRetired.selectedKeys).toEqual([]);
    expect(resolveImageModelKeys(['doubao:doubao-seedream-5-0-260128'], null, [])).toEqual([]);
  });

  it('never substitutes a default for a text or image selection emptied by retirement, across reloads', () => {
    // Sunburst on OpenRouter and OpenAI are enabled: the first-visit default is available.
    const sunburstProviders: ProviderInfo[] = [
      ...providers,
      ...(['openai', 'openrouter'] as const).map((id) => ({
        id,
        displayName: id,
        models: [{
          ...providers[0]!.models[0]!, providerId: id,
          model: id === 'openai' ? 'gpt-image-2.6-sunburst' : 'openai/gpt-image-2.6-sunburst',
          modes: ['text-to-image' as const, 'image-to-image' as const], imageInput: { maxImages: 16 },
        }],
      })),
    ];
    const textModels = buildAvailableModelTargets(sunburstProviders, []);
    const imageModels = buildAvailableModelTargets(sunburstProviders, [], 'image-to-image');
    expect(resolveImageModelKeys(null, null, imageModels)).toEqual(['openai:gpt-image-2.6-sunburst']);

    let stored = JSON.stringify({
      selectedKeys: ['doubao:doubao-seedream-4-5-251128'],
      imageSelectedKeys: ['doubao:doubao-seedream-4-0-250828'],
      aspectRatio: '1:1',
      count: 1,
      seed: '',
      negativePrompt: '',
    });
    for (let reload = 0; reload < 3; reload += 1) {
      const restored = restoreGenerateConfiguration(stored, textModels, imageModels);
      // Fresh page: the draft holds no image models yet.
      const imageKeys = resolveImageModelKeys(null, restored.imageSelectedKeys, imageModels);
      expect(restored.selectedKeys).toEqual([]);
      expect(imageKeys).toEqual([]);
      // What the page writes back is read again on the next reload.
      stored = JSON.stringify({ ...restored, imageSelectedKeys: imageKeys });
    }

    // A live draft that still names the retired model is cleared, not replaced.
    expect(resolveImageModelKeys(['zenmux:openai/gpt-image-1.5'], null, imageModels)).toEqual([]);
    // Retired keys beside an active one keep only the active one.
    expect(resolveImageModelKeys(
      ['fal:fal-ai/gpt-image-1.5', 'openrouter:openai/gpt-image-2.6-sunburst'], null, imageModels,
    )).toEqual(['openrouter:openai/gpt-image-2.6-sunburst']);
    // A model only disabled since it was chosen still leads to the first-visit default.
    const disabled = restoreGenerateConfiguration(
      JSON.stringify({ ...JSON.parse(stored), imageSelectedKeys: ['doubao:seedream'] }),
      textModels,
      imageModels,
    );
    expect(disabled.imageSelectedKeys).toBeNull();
    expect(resolveImageModelKeys(null, disabled.imageSelectedKeys, imageModels))
      .toEqual(['openai:gpt-image-2.6-sunburst']);
  });

  it('keeps a saved size tier only while the selected models offer it', () => {
    const control = {
      optionKey: 'imageSize' as const,
      choices: [{ value: '1K', label: '1K' }, { value: '8K', label: '8K' }],
    };
    expect(normalizeResolution('8K', control)).toBe('8K');
    expect(normalizeResolution('4K', control)).toBe('');
    expect(normalizeResolution('8K', null)).toBe('');
    const models = buildAvailableModelTargets(providers, []);
    expect(restoreGenerateConfiguration(
      JSON.stringify({ ...JSON.parse(saved), resolution: '8K' }),
      models,
    ).resolution).toBe('8K');
    expect(restoreGenerateConfiguration(
      JSON.stringify({ ...JSON.parse(saved), resolution: 8 }),
      models,
    ).selectedKeys).toEqual(models.slice(0, 1).map((model) => model.target.provider + ':' + model.target.model));
  });
});

it('remembers the default session for editor results before any manual switch', () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('window', { localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) } });
  try {
    expect(restoreGenerateSession('p', [{ id: 'first' }])).toBe('first');
    expect(storage.get(lastSessionStorageKey('p'))).toBe('first');
    expect(restoreGenerateSession('p', [{ id: 'other' }, { id: 'first' }])).toBe('first');
  } finally {
    vi.unstubAllGlobals();
  }
});

const providers: ProviderInfo[] = [
  {
    id: 'fal',
    displayName: 'fal.ai',
    models: [
      {
        providerId: 'fal',
        model: 'flux',
        displayName: 'FLUX',
        modes: ['text-to-image'],
        maxCount: 4,
        supportedSizes: ['square'],
        supportedAspectRatios: ['1:1'],
        supportsNegativePrompt: false,
        supportsSeed: true,
        protocol: 'async',
        defaultSize: 'square',
      },
    ],
  },
];

describe('generate state', () => {
  it('uses enabled-by-default preferences and removes explicit disabled models', () => {
    expect(buildAvailableModelTargets(providers, [])).toHaveLength(1);
    expect(
      buildAvailableModelTargets(providers, [
        { provider: 'fal', model: 'flux', enabled: false, updatedAt: 'now' },
      ]),
    ).toEqual([]);
  });

  it('restores composition settings and discards no-longer-available models', () => {
    const models = buildAvailableModelTargets(providers, []);

    expect(
      restoreGenerateConfiguration(
        JSON.stringify({
          selectedKeys: ['fal:flux', 'retired:model', 'fal:flux'],
          aspectRatio: '3:2',
          count: 3,
          seed: '42',
          negativePrompt: 'blurry',
        }),
        models,
      ),
    ).toEqual({
      selectedKeys: ['fal:flux'],
      // Saved before image-to-image existed: its own fields take defaults.
      imageSelectedKeys: null,
      aspectRatio: '3:2',
      imageAspectRatio: '',
      roleNote: true,
      // Saved before quality existed: restores as the provider default.
      quality: '',
      resolution: '',
      count: 3,
      seed: '42',
      negativePrompt: 'blurry',
    });
  });

  it('lists only image-input models in image-to-image and picks Sunburst first', () => {
    const imageProviders: ProviderInfo[] = [
      ...providers,
      {
        id: 'openrouter',
        displayName: 'OpenRouter',
        models: [{
          ...providers[0]!.models[0]!, providerId: 'openrouter', model: 'openai/gpt-image-2.6-sunburst',
          modes: ['text-to-image', 'image-to-image'], imageInput: { maxImages: 16, regionControl: 'markup' },
        }],
      },
      {
        id: 'openai',
        displayName: 'OpenAI',
        models: [{
          ...providers[0]!.models[0]!, providerId: 'openai', model: 'gpt-image-2.6-sunburst',
          modes: ['text-to-image', 'image-to-image'], imageInput: { maxImages: 16 },
        }],
      },
    ];
    const imageModels = buildAvailableModelTargets(imageProviders, [], 'image-to-image');
    expect(imageModels.map((model) => model.target.provider)).toEqual(['openrouter', 'openai']);
    expect(imageModels.map((model) => model.regionControl)).toEqual([true, false]);
    expect(defaultImageModelKeys(imageModels)).toEqual(['openai:gpt-image-2.6-sunburst']);
    expect(defaultImageModelKeys(imageModels.slice(0, 1))).toEqual([
      'openrouter:openai/gpt-image-2.6-sunburst',
    ]);
    expect(defaultImageModelKeys([])).toEqual([]);
  });

  it('restores the image-to-image selection against the image model list, not the text one', () => {
    const textModels = buildAvailableModelTargets(providers, []);
    const imageModels = [{
      target: { provider: 'openai' as const, model: 'gpt-image-2.6-sunburst' },
      providerName: 'OpenAI', displayName: 'Sunburst', protocol: 'sync' as const, regionControl: true,
    }];
    const restored = restoreGenerateConfiguration(
      JSON.stringify({
        selectedKeys: ['fal:flux'],
        imageSelectedKeys: ['openai:gpt-image-2.6-sunburst', 'fal:flux'],
        aspectRatio: '1:1', count: 1, seed: '', negativePrompt: '',
      }),
      textModels,
      imageModels,
    );
    expect(restored.selectedKeys).toEqual(['fal:flux']);
    expect(restored.imageSelectedKeys).toEqual(['openai:gpt-image-2.6-sunburst']);
  });

  it('keeps the image model choice null until there is something to pick', () => {
    const sunburst = [{
      target: { provider: 'openai' as const, model: 'gpt-image-2.6-sunburst' },
      providerName: 'OpenAI', displayName: 'Sunburst', protocol: 'sync' as const, regionControl: true,
    }];
    // No image model configured yet: nothing is saved, so Sunburst wins later.
    expect(resolveImageModelKeys(null, null, [])).toBeNull();
    expect(resolveImageModelKeys(null, null, sunburst)).toEqual(['openai:gpt-image-2.6-sunburst']);
    // A remembered choice that is still enabled is kept.
    expect(resolveImageModelKeys(null, ['openai:gpt-image-2.6-sunburst'], sunburst)).toEqual([
      'openai:gpt-image-2.6-sunburst',
    ]);
    // Models disabled since the draft chose them are dropped, falling back to the default.
    expect(resolveImageModelKeys(['doubao:seedream'], null, sunburst)).toEqual([
      'openai:gpt-image-2.6-sunburst',
    ]);
    // With nothing left at all, the live draft is cleared rather than left stale.
    expect(resolveImageModelKeys(['doubao:seedream'], null, [])).toEqual([]);
  });

  it('restores a remembered quality tier', () => {
    const models = buildAvailableModelTargets(providers, []);
    expect(
      restoreGenerateConfiguration(
        JSON.stringify({
          selectedKeys: ['fal:flux'],
          aspectRatio: '1:1',
          quality: 'xhigh',
          count: 1,
          seed: '',
          negativePrompt: '',
        }),
        models,
      ).quality,
    ).toBe('xhigh');
  });

  it('falls back to the first available model for missing or invalid settings', () => {
    const models = buildAvailableModelTargets(providers, []);

    expect(restoreGenerateConfiguration(null, models)).toMatchObject({
      selectedKeys: ['fal:flux'],
      count: 1,
    });
    expect(restoreGenerateConfiguration('{bad json', models)).toMatchObject({
      selectedKeys: ['fal:flux'],
      count: 1,
    });
  });

  it('accepts only whole count values inside the current model range', () => {
    expect(parseGenerateCountInput('4', 4)).toBe(4);
    expect(parseGenerateCountInput('5', 4)).toBeNull();
    expect(parseGenerateCountInput('0', 4)).toBeNull();
    expect(parseGenerateCountInput('', 4)).toBeNull();
    expect(parseGenerateCountInput('1.5', 4)).toBeNull();
    expect(clampGenerateCount(5, 4)).toBe(4);
    expect(clampGenerateCount(0, 4)).toBe(1);
  });

  it('ignores stale submit responses and preserves the current task on back', () => {
    let state = createInitialGenerateTaskState('old');
    state = generateTaskReducer(state, { type: 'submit-started', sequence: 2 });
    expect(
      generateTaskReducer(state, {
        type: 'submit-succeeded',
        sequence: 1,
        generationId: 'stale',
      }),
    ).toEqual(state);
    state = generateTaskReducer(state, {
      type: 'submit-succeeded',
      sequence: 2,
      generationId: 'new',
    });
    expect(state.currentGenerationId).toBe('new');
    expect(generateTaskReducer(state, { type: 'back-to-compose' })).toMatchObject({
      view: 'compose',
      currentGenerationId: 'new',
    });
  });

  it('dismisses a result without allowing late snapshots to reopen it', () => {
    const snapshot: GenerationView = {
      inputs: [],
      id: 'old', sessionId: 's', projectId: 'p', prompt: 'old prompt',
      status: 'completed', createdAt: 'now', updatedAt: 'now', jobs: [], images: [],
    };
    let state = createInitialGenerateTaskState('old');
    state = generateTaskReducer(state, {
      type: 'snapshot-received', generationId: 'old', snapshot,
    });
    state = generateTaskReducer(state, { type: 'dismiss-stage' });
    expect(state).toMatchObject({
      view: 'compose', currentGenerationId: null, snapshot: null,
    });
    expect(generateTaskReducer(state, {
      type: 'snapshot-received', generationId: 'old', snapshot,
    })).toBe(state);
    state = generateTaskReducer(state, { type: 'open-stage', generationId: 'next' });
    expect(state).toMatchObject({ currentGenerationId: 'next', snapshot: null });
  });

  it('replaces the result while keeping stale snapshots out of the next run', () => {
    let state = createInitialGenerateTaskState('old');
    state = generateTaskReducer(state, { type: 'submit-started', sequence: 1 });
    expect(state.currentGenerationId).toBe('old');
    state = generateTaskReducer(state, {
      type: 'submit-succeeded', sequence: 1, generationId: 'next',
    });
    expect(state).toMatchObject({ currentGenerationId: 'next', snapshot: null });
  });

  it('derives partial completion only from terminal mixed jobs', () => {
    const view: GenerationView = {
      inputs: [],
      id: 'g',
      sessionId: 's',
      projectId: 'p',
      prompt: 'prompt',
      status: 'completed',
      createdAt: 'now',
      updatedAt: 'now',
      jobs: [
        { id: 'a', provider: 'fal', model: 'flux', status: 'completed' },
        { id: 'b', provider: 'fal', model: 'flux', status: 'failed' },
      ],
      images: [],
    };
    expect(summarizeGeneration(view).displayStatus).toBe('partial');
  });
});

describe('quality options', () => {
  it('offers a provider default only when no explicit auto tier exists', () => {
    expect(qualityOptions([])).toEqual([]);
    expect(qualityOptions(['low', 'medium'])).toEqual(['', 'low', 'medium']);
    expect(qualityOptions(['auto', 'low', 'max'])).toEqual(['auto', 'low', 'max']);
  });

  it('keeps an offered tier and otherwise falls back to the first option', () => {
    expect(normalizeQuality('max', ['auto', 'high', 'max'])).toBe('max');
    expect(normalizeQuality('max', ['low', 'medium'])).toBe('');
    expect(normalizeQuality('', ['auto', 'high'])).toBe('auto');
    expect(normalizeQuality('high', [])).toBe('');
  });
});
