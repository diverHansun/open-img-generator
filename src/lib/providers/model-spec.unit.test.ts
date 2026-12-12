import { describe, expect, it } from 'vitest';
import { providerCatalog } from '../provider-config/catalog';
import { getModelSpec } from './model-spec-index';
import { PROVIDER_IDS, type ImageInputLimits } from './types';
import { makeProviderCapabilities } from '../../../tests/factories';
import {
  DATA_URL_INPUT_LIMITS,
  defineProviderModelSpecs,
  modelCapabilities,
  modelCapabilityMap,
  unsupportedModelSubmitResult,
} from './model-spec';

describe('provider model specifications', () => {
  it('projects private profiles into public capabilities', () => {
    const specs = defineProviderModelSpecs([
      {
        capabilities: makeProviderCapabilities({ model: 'model-a' }),
        profile: { kind: 'private-profile' as const },
      },
    ]);

    expect(modelCapabilities(specs)).toEqual([
      expect.objectContaining({ model: 'model-a' }),
    ]);
    expect(modelCapabilityMap(specs).get('model-a')).toMatchObject({ model: 'model-a' });
    expect(JSON.stringify(modelCapabilities(specs))).not.toContain('private-profile');
  });

  it('rejects duplicate model identifiers during provider initialization', () => {
    expect(() => defineProviderModelSpecs([
      {
        capabilities: makeProviderCapabilities({ model: 'duplicate' }),
        profile: { kind: 'first' as const },
      },
      {
        capabilities: makeProviderCapabilities({ model: 'duplicate' }),
        profile: { kind: 'second' as const },
      },
    ])).toThrow('duplicate model IDs');
  });

  it('returns a uniform non-billable error for unknown models', () => {
    expect(unsupportedModelSubmitResult('fal')).toEqual({
      kind: 'failed',
      error: {
        code: 'INVALID_REQUEST',
        message: 'Unsupported model for provider fal',
        retryable: false,
        httpStatus: 400,
        disposition: 'not_started',
        diagnostic: {
          providerId: 'fal',
          category: 'model_or_endpoint',
          providerCode: 'unsupported_model',
        },
      },
    });
  });
});

const limits: ImageInputLimits = { encoding: 'base64', formats: ['png'], maxBytes: 100 };
it.each([
  [true, false, true], [true, true, false], [false, true, true],
  [true, false, false], [false, true, false], [false, false, true],
])('rejects inconsistent declarations (mode %s, capability %s, limits %s)', (mode, capability, internal) => {
  const capabilities = makeProviderCapabilities({
    modes: mode ? ['image-to-image'] : ['text-to-image'],
    imageInput: capability ? { maxImages: 4 } : undefined,
  });
  expect(() => defineProviderModelSpecs([{ capabilities, profile: {}, imageInputLimits: internal ? limits : undefined }]))
    .toThrow('Inconsistent image input');
});

it.each([
  { maxBytes: -1 }, { formats: [] }, { maxEdge: 0 }, { maxTotalBytes: 1.5 },
  { maxPixels: NaN }, { maxAspectRatio: 0.5 }, { minEdge: 2, maxEdge: 1 },
])('rejects invalid input limits %o', invalid => {
  const capabilities = makeProviderCapabilities({ modes: ['image-to-image'], imageInput: { maxImages: 1 } });
  expect(() => defineProviderModelSpecs([{ capabilities, profile: {}, imageInputLimits: { ...limits, ...invalid } }]))
    .toThrow('Invalid image input');
});

it('resolves all models from all nine catalog providers with no private limits in the catalog', () => {
  expect(providerCatalog.map(entry => entry.providerId).sort()).toEqual([...PROVIDER_IDS].sort());
  for (const provider of providerCatalog) {
    expect(provider.models.length).toBeGreaterThan(0);
    for (const model of provider.models) {
      expect(getModelSpec(provider.providerId, model.model)?.capabilities).toEqual(model);
      expect(model).not.toHaveProperty('imageInputLimits');
    }
    expect(getModelSpec(provider.providerId, 'unknown-model')).toBeUndefined();
  }
});

it('caps the total encoded data-URL input at 40 MiB', () => {
  expect(DATA_URL_INPUT_LIMITS.maxTotalBytes).toBe(40 * 1024 ** 2);
});

it.each([
  ['4-0-250828', 14], ['4-5-251128', 14], ['5-0-lite-260128', 14],
  ['5-0-260128', 10], ['5-0-flash-260915', 10],
] as const)('applies the Ark constraints for seedream-%s', (id, maxImages) => {
  const spec = getModelSpec('doubao', 'doubao-seedream-' + id)!;
  expect(spec.imageInputLimits).toMatchObject({
    maxBytes: 10 * 1024 ** 2, maxTotalBytes: 40 * 1024 ** 2,
    minEdge: 15, maxPixels: 36_000_000, maxAspectRatio: 16, encoding: 'data-url',
  });
  expect(spec.capabilities.imageInput).toEqual({ maxImages });
  expect(maxImages + spec.capabilities.maxCount).toBeLessThanOrEqual(15);
});

it.each([{ maxImages: 0 }, { maxImages: 1.5 }, { maxImages: 1, maxCount: -2 }])(
  'rejects invalid public input capability %o', imageInput => {
    const capabilities = makeProviderCapabilities({ modes: ['image-to-image'], imageInput });
    expect(() => defineProviderModelSpecs([{ capabilities, profile: {}, imageInputLimits: limits }]))
      .toThrow('Invalid image input');
  },
);

it('declares the FLUX short edge and pixel limits for input adaptation', () => {
  const limits = getModelSpec('openrouter', 'black-forest-labs/flux-3-image')?.imageInputLimits;
  expect(limits).toMatchObject({
    encoding: 'data-url', minEdge: 256, maxPixels: 16_777_216, maxTotalBytes: 40 * 1024 ** 2,
  });
});
