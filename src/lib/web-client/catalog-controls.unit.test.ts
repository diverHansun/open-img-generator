import { describe, expect, it } from 'vitest';

import { buildAvailableModelTargets } from '@/components/generate/generate-state';
import { doubaoModelSpecs } from '@/lib/providers/capabilities/doubao';
import { falModelSpecs } from '@/lib/providers/capabilities/fal';
import { googleModelSpecs } from '@/lib/providers/capabilities/google';
import { openaiModelSpecs } from '@/lib/providers/capabilities/openai';
import { openrouterModelSpecs } from '@/lib/providers/capabilities/openrouter';
import { qwenModelSpecs } from '@/lib/providers/capabilities/qwen';
import { siliconflowModelSpecs } from '@/lib/providers/capabilities/siliconflow';
import { xaiModelSpecs } from '@/lib/providers/capabilities/xai';
import { zenmuxModelSpecs } from '@/lib/providers/capabilities/zenmux';
import type { ProviderModelSpec } from '@/lib/providers/model-spec';

import {
  buildSubmitGenerationRequest,
  deriveGenerationControls,
  resolutionProviderOptions,
} from './capabilities';
import type { GenerationTarget, ProviderId, ProviderInfo } from './types';

// The frontend rules run against the real catalog so a spec change that
// breaks a control shows up here, not only in the browser.
const SPECS: Record<ProviderId, ReadonlyMap<string, ProviderModelSpec<unknown>>> = {
  doubao: doubaoModelSpecs,
  fal: falModelSpecs,
  google: googleModelSpecs,
  openai: openaiModelSpecs,
  openrouter: openrouterModelSpecs,
  qwen: qwenModelSpecs,
  siliconflow: siliconflowModelSpecs,
  xai: xaiModelSpecs,
  zenmux: zenmuxModelSpecs,
};

const providers: ProviderInfo[] = (Object.keys(SPECS) as ProviderId[]).map((id) => ({
  id,
  displayName: id,
  models: [...SPECS[id].values()].map((spec) => spec.capabilities),
}));

const NB3 = {
  google: { provider: 'google', model: 'gemini-nano-banana-3' },
  zenmux: { provider: 'zenmux', model: 'google/gemini-nano-banana-3' },
  openrouter: { provider: 'openrouter', model: 'google/gemini-nano-banana-3' },
  fal: { provider: 'fal', model: 'google/nano-banana-3' },
} as const satisfies Record<string, GenerationTarget>;
const XAI = { provider: 'xai', model: 'grok-imagine-image-2.0' } as const;
const SEEDREAM_40 = { provider: 'doubao', model: 'doubao-seedream-4-0-20260415' } as const;
const SEEDREAM_5X = [
  { provider: 'doubao', model: 'doubao-seedream-5-0-pro-260628' },
  { provider: 'doubao', model: 'doubao-seedream-5-0-flash-260915' },
  { provider: 'doubao', model: 'doubao-seedream-5-5-261028' },
] as const;
const MOSS = { provider: 'siliconflow', model: 'OpenMOSS-Team/MOSS-Image' } as const;
const QWEN = { provider: 'qwen', model: 'qwen-image-3.0' } as const;

function controls(targets: GenerationTarget[], mode: 'text-to-image' | 'image-to-image' = 'text-to-image') {
  return deriveGenerationControls(providers, targets, mode);
}

function tiers(targets: GenerationTarget[]) {
  const control = controls(targets).resolution;
  return control && { key: control.optionKey, values: control.choices.map((choice) => choice.value) };
}

function inputs(length: number) {
  return Array.from({ length }, (_, index) => ({
    number: index + 1,
    role: index === 0 ? 'main' as const : 'reference' as const,
    source: 'uploaded' as const,
    id: 'upload-' + index,
  }));
}

describe('resolution tiers per provider option key', () => {
  it('uses imageSize on Google and ZenMux, resolution on fal/OpenRouter/xAI, size on Seedream', () => {
    expect(tiers([NB3.google])).toEqual({ key: 'imageSize', values: ['1K', '2K', '4K', '8K'] });
    expect(tiers([NB3.zenmux])).toEqual({ key: 'imageSize', values: ['1K', '2K', '4K', '8K'] });
    expect(tiers([NB3.openrouter])).toEqual({ key: 'resolution', values: ['1K', '2K', '4K', '8K'] });
    expect(tiers([NB3.fal])).toEqual({ key: 'resolution', values: ['1K', '2K', '4K', '8K'] });
    // xAI keeps its own lowercase enum when it is the only target.
    expect(tiers([XAI])).toEqual({ key: 'resolution', values: ['1k', '1.5k', '2k'] });
    expect(controls([XAI]).resolution?.choices.map((choice) => choice.label)).toEqual(['1K', '1.5K', '2K']);
    expect(tiers([SEEDREAM_40])).toEqual({ key: 'size', values: ['1K', '2K', '4K'] });
    for (const target of SEEDREAM_5X) {
      expect(tiers([target])).toEqual({ key: 'size', values: ['1K', '1.5K', '2K'] });
    }
  });

  it('intersects tiers of targets that share one key', () => {
    expect(tiers([NB3.google, NB3.zenmux])).toEqual({ key: 'imageSize', values: ['1K', '2K', '4K', '8K'] });
    expect(tiers([NB3.google, { provider: 'google', model: 'gemini-3-pro-image' }]))
      .toEqual({ key: 'imageSize', values: ['1K', '2K', '4K'] });
    expect(tiers([SEEDREAM_40, ...SEEDREAM_5X])).toEqual({ key: 'size', values: ['1K', '2K'] });
    // OpenRouter matches exactly, xAI lowercases itself: send the exact casing.
    expect(tiers([NB3.openrouter, XAI])).toEqual({ key: 'resolution', values: ['1K', '2K'] });
    expect(tiers([XAI, NB3.fal])).toEqual({ key: 'resolution', values: ['1K', '2K'] });
  });

  it('drops a tier that two exact-match targets spell differently', () => {
    // fal FLUX 3 declares lowercase 1k/2k/4k; fal Nano Banana 3 declares 1K/2K/4K.
    expect(tiers([NB3.fal, { provider: 'fal', model: 'blackforestlabs/flux-3/text-to-image' }])).toBeNull();
  });

  it('hides the control instead of leaking a foreign key across providers', () => {
    expect(tiers([NB3.google, NB3.fal])).toBeNull();
    expect(tiers([NB3.zenmux, NB3.openrouter])).toBeNull();
    expect(tiers([SEEDREAM_40, NB3.fal])).toBeNull();
    expect(tiers([SEEDREAM_40, NB3.google])).toBeNull();
    expect(tiers([NB3.google, QWEN])).toBeNull();
    expect(tiers([NB3.fal, { provider: 'fal', model: 'fal-ai/flux/schnell' }])).toBeNull();
    expect(tiers([{ provider: 'zenmux', model: 'openai/gpt-image-2' }])).toBeNull();
    expect(tiers([MOSS])).toBeNull();
  });

  it('builds options with only the shared key and rejects any other', () => {
    const shared = controls([NB3.google, NB3.zenmux]).resolution;
    expect(resolutionProviderOptions(shared, '8K')).toEqual({ imageSize: '8K' });
    expect(resolutionProviderOptions(shared, '')).toBeNull();
    expect(resolutionProviderOptions(shared, '3K')).toBeNull();
    expect(resolutionProviderOptions(null, '8K')).toBeNull();
    expect(resolutionProviderOptions(controls([NB3.google, NB3.fal]).resolution, '2K')).toBeNull();

    const request = { prompt: 'p', sessionId: 's' };
    expect(buildSubmitGenerationRequest(
      { ...request, targets: [NB3.google, NB3.zenmux], providerOptions: { imageSize: '8K' } },
      providers,
    ).providerOptions).toEqual({ imageSize: '8K' });
    expect(() => buildSubmitGenerationRequest(
      { ...request, targets: [NB3.google, NB3.fal], providerOptions: { imageSize: '2K' } },
      providers,
    )).toThrow('Resolution is not shared');
    expect(() => buildSubmitGenerationRequest(
      { ...request, targets: [SEEDREAM_40], providerOptions: { resolution: '2K' } },
      providers,
    )).toThrow('Resolution is not shared');
    expect(() => buildSubmitGenerationRequest(
      { ...request, targets: [SEEDREAM_5X[0]], providerOptions: { size: '4K' } },
      providers,
    )).toThrow('Resolution is not shared');
  });
});

describe('new aspect ratios', () => {
  it('offers the extended ratios and intersects them across targets', () => {
    expect(controls([NB3.google]).aspectRatios).toEqual(expect.arrayContaining(['1:8', '8:1', '1:4', '4:1']));
    expect(controls([NB3.fal]).aspectRatios).toEqual(expect.arrayContaining(['auto', '1:8', '8:1']));
    expect(controls([XAI]).aspectRatios).toContain('5:2');
    expect(controls([MOSS]).aspectRatios).toEqual(['1:1', '13:19', '19:13', '7:9', '9:7', '4:7', '7:4', '7:3']);
    expect(controls([NB3.google, NB3.zenmux, NB3.openrouter, NB3.fal]).aspectRatios)
      .toEqual(expect.arrayContaining(['1:8', '8:1']));
    expect(controls([NB3.google, NB3.fal]).aspectRatios).not.toContain('auto');
    expect(controls([XAI, NB3.google]).aspectRatios).not.toContain('5:2');
    expect(controls([MOSS, NB3.google]).aspectRatios).toEqual(['1:1']);
  });

  it('rejects a ratio that one selected target lacks', () => {
    expect(() => buildSubmitGenerationRequest(
      { prompt: 'p', sessionId: 's', targets: [XAI, NB3.google], aspectRatio: '5:2' },
      providers,
    )).toThrow('not shared');
    expect(buildSubmitGenerationRequest(
      { prompt: 'p', sessionId: 's', targets: [MOSS], aspectRatio: '13:19' },
      providers,
    ).aspectRatio).toBe('13:19');
  });
});

describe('reference images, markup and seed', () => {
  const cases: [string, GenerationTarget, number][] = [
    ['xAI 2.0', XAI, 5],
    ...Object.entries(NB3).map(([name, target]): [string, GenerationTarget, number] => [`Nano Banana 3 ${name}`, target, 14]),
    ['Seedream 4.0', SEEDREAM_40, 14],
    ...SEEDREAM_5X.map((target): [string, GenerationTarget, number] => [target.model, target, 10]),
  ];

  it.each(cases)('%s admits its max and rejects max+1', (_name, target, max) => {
    expect(controls([target], 'image-to-image').maxImages).toBe(max);
    const request = { prompt: 'p', sessionId: 's', mode: 'image-to-image' as const, targets: [target] };
    expect(buildSubmitGenerationRequest({ ...request, inputs: inputs(max) }, providers).inputs)
      .toHaveLength(max);
    expect(() => buildSubmitGenerationRequest({ ...request, inputs: inputs(max + 1) }, providers))
      .toThrow('Input images exceed');
  });

  it('keeps main/reference order in the submitted request', () => {
    const ordered = inputs(5);
    const built = buildSubmitGenerationRequest(
      { prompt: 'p', sessionId: 's', mode: 'image-to-image', targets: [XAI], inputs: ordered },
      providers,
    );
    expect(built.inputs?.map((input) => [input.number, input.role, input.id])).toEqual(
      ordered.map((input) => [input.number, input.role, input.id]),
    );
  });

  it('uses the strictest limit across a mixed selection', () => {
    expect(controls([NB3.google, XAI], 'image-to-image').maxImages).toBe(5);
    expect(controls([SEEDREAM_40, SEEDREAM_5X[2]], 'image-to-image').maxImages).toBe(10);
  });

  it('keeps markup to the existing six models', () => {
    const imageModels = buildAvailableModelTargets(providers, [], 'image-to-image');
    const markup = imageModels.filter((model) => model.regionControl).map((model) =>
      model.target.provider + ':' + model.target.model);
    expect(markup).toHaveLength(6);
    for (const target of [...Object.values(NB3), XAI, SEEDREAM_40, ...SEEDREAM_5X]) {
      expect(markup).not.toContain(target.provider + ':' + target.model);
      expect(imageModels.some((model) =>
        model.target.provider === target.provider && model.target.model === target.model)).toBe(true);
    }
  });

  it('hides seed when only Seedream is selected or Seedream joins a seed model', () => {
    expect(controls([SEEDREAM_40]).canSetSeed).toBe(false);
    for (const target of SEEDREAM_5X) expect(controls([target]).canSetSeed).toBe(false);
    expect(controls([QWEN]).canSetSeed).toBe(true);
    expect(controls([QWEN, SEEDREAM_40]).canSetSeed).toBe(false);
    expect(() => buildSubmitGenerationRequest(
      { prompt: 'p', sessionId: 's', targets: [SEEDREAM_40], seed: 7 },
      providers,
    )).toThrow('Seed is not supported');
  });
});

describe('active catalog', () => {
  it('lists the new Seedream image models in order and keeps Seedance as video', () => {
    const doubao = providers.find((provider) => provider.id === 'doubao')!;
    expect(doubao.models.map((model) => [model.model, model.displayName, model.mediaKind ?? 'image'])).toEqual([
      ['doubao-seedream-4-0-20260415', 'Seedream 4.0', 'image'],
      ['doubao-seedream-5-0-pro-260628', 'Seedream 5.0 Pro', 'image'],
      ['doubao-seedream-5-0-flash-260915', 'Seedream 5.0 Flash', 'image'],
      ['doubao-seedream-5-5-261028', 'Seedream 5.5', 'image'],
      ['doubao-seedance-1-5-pro-251215', 'Seedance 1.5 Pro', 'video'],
      ['doubao-seedance-2-0-260128', 'Seedance 2.0', 'video'],
      ['doubao-seedance-2-0-fast-260128', 'Seedance 2.0 Fast', 'video'],
    ]);
    const images = buildAvailableModelTargets([doubao], []);
    expect(images.map((model) => model.displayName)).toEqual([
      'Seedream 4.0', 'Seedream 5.0 Pro', 'Seedream 5.0 Flash', 'Seedream 5.5',
    ]);
  });

  it('never offers a retired model', () => {
    const keys = buildAvailableModelTargets(providers, []).map((model) =>
      model.target.provider + ':' + model.target.model);
    for (const retired of [
      'doubao:doubao-seedream-4-0-250828',
      'doubao:doubao-seedream-4-5-251128',
      'doubao:doubao-seedream-5-0-lite-260128',
      'doubao:doubao-seedream-5-0-260128',
      'fal:fal-ai/gpt-image-1/text-to-image',
      'fal:fal-ai/gpt-image-1.5',
      'zenmux:openai/gpt-image-1.5',
    ]) {
      expect(keys).not.toContain(retired);
    }
    expect(keys.filter((key) => key.endsWith('nano-banana-3'))).toHaveLength(4);
  });
});
