import type { ProviderImageOutputSpec } from './model-spec';

const RETIRED_DOUBAO = [
  'doubao-seedream-4-0-250828',
  'doubao-seedream-4-5-251128',
  'doubao-seedream-5-0-lite-260128',
  'doubao-seedream-5-0-260128',
];

const RETIRED_REMOTE_OUTPUTS = new Map<string, ProviderImageOutputSpec>([
  ['fal:fal-ai/gpt-image-1/text-to-image', { delivery: 'remote', allowedRemoteHosts: ['.fal.media', '.fal.ai'] }],
  ['fal:fal-ai/gpt-image-1.5', { delivery: 'remote', allowedRemoteHosts: ['.fal.media', '.fal.ai'] }],
  ['zenmux:openai/gpt-image-1.5', { delivery: 'mixed', allowedRemoteHosts: ['.zenmux.ai', '.openai.com'] }],
]);

export function isRetiredModel(provider: string, model: string): boolean {
  return (provider === 'doubao' && RETIRED_DOUBAO.includes(model))
    || RETIRED_REMOTE_OUTPUTS.has(`${provider}:${model}`);
}

// Historical remote URLs and already accepted fal handles still need their
// original host rules when they reach result storage or download.
export function retiredImageOutput(provider: string, model: string): ProviderImageOutputSpec | undefined {
  return RETIRED_REMOTE_OUTPUTS.get(`${provider}:${model}`);
}
