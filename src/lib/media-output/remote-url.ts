import { isIP } from 'node:net';

import { doubaoModelSpecs } from '../providers/capabilities/doubao';
import { falModelSpecs } from '../providers/capabilities/fal';
import { qwenModelSpecs } from '../providers/capabilities/qwen';
import { siliconflowModelSpecs } from '../providers/capabilities/siliconflow';
import { zenmuxModelSpecs } from '../providers/capabilities/zenmux';
import { zhipuModelSpecs } from '../providers/capabilities/zhipu';
import { openaiModelSpecs } from '../providers/capabilities/openai';
import { xaiModelSpecs } from '../providers/capabilities/xai';
import { googleModelSpecs } from '../providers/capabilities/google';
import { openrouterModelSpecs } from '../providers/capabilities/openrouter';
import type { ProviderImageOutputSpec, ProviderModelSpec } from '../providers/model-spec';
import type { ProviderId } from '../providers/types';
import { hostMatchesRule } from '../storage/image-url-policy';

const MAX_REMOTE_URL_LENGTH = 8 * 1024;

export class RemoteImageUrlError extends Error {
  readonly code = 'REMOTE_IMAGE_URL_REJECTED';
}

const MODEL_SPECS_BY_PROVIDER: Readonly<
  Record<ProviderId, ReadonlyMap<string, ProviderModelSpec<unknown>>>
> = {
  doubao: doubaoModelSpecs,
  fal: falModelSpecs,
  qwen: qwenModelSpecs,
  siliconflow: siliconflowModelSpecs,
  zenmux: zenmuxModelSpecs,
  zhipu: zhipuModelSpecs,
  openai: openaiModelSpecs,
  google: googleModelSpecs,
  xai: xaiModelSpecs,
  openrouter: openrouterModelSpecs,
};

function modelSpec(provider: ProviderId, model: string): ProviderModelSpec<unknown> | undefined {
  return MODEL_SPECS_BY_PROVIDER[provider]?.get(model);
}

function parseAllowedRemoteUrl(rawUrl: string, output: ProviderImageOutputSpec): URL {
  if (rawUrl.length === 0 || rawUrl.length > MAX_REMOTE_URL_LENGTH) {
    throw new RemoteImageUrlError('Remote image URL length is invalid');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new RemoteImageUrlError('Remote image URL is invalid');
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.hash !== ''
  ) {
    throw new RemoteImageUrlError('Remote image URL structure is not allowed');
  }
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname || hostname === 'localhost' || isIP(hostname) !== 0) {
    throw new RemoteImageUrlError('Remote image host is not allowed');
  }
  if (!output.allowedRemoteHosts.some((rule) => hostMatchesRule(hostname, rule))) {
    throw new RemoteImageUrlError('Remote image host is not declared by the model');
  }
  return parsed;
}

export type AcceptedRemoteImage = {
  url: string;
  hostname: string;
  expiresAt: string | null;
};

/** Structural validation only: this deliberately performs no DNS or media request. */
export function acceptProviderRemoteImage(
  provider: ProviderId,
  model: string,
  rawUrl: string,
  now = Date.now(),
): AcceptedRemoteImage {
  const output = modelSpec(provider, model)?.imageOutput;
  if (!output || output.delivery === 'inline') {
    throw new RemoteImageUrlError('Model does not declare remote image output');
  }
  const parsed = parseAllowedRemoteUrl(rawUrl, output);
  return {
    url: parsed.toString(),
    hostname: parsed.hostname.toLowerCase().replace(/\.$/, ''),
    expiresAt: output.remoteTtlMs === undefined
      ? null
      : new Date(now + output.remoteTtlMs).toISOString(),
  };
}

/** How long a model's signed result URLs stay valid, when the provider documents it. */
export function providerRemoteTtlMs(provider: ProviderId, model: string): number | undefined {
  const output = modelSpec(provider, model)?.imageOutput;
  return output && output.delivery !== 'inline' ? output.remoteTtlMs : undefined;
}

/** CDN host rules a model declares for its remote image output, if any. */
export function providerRemoteHostRules(
  provider: ProviderId,
  model: string,
): readonly string[] {
  const output = modelSpec(provider, model)?.imageOutput;
  return output && output.delivery !== 'inline' ? output.allowedRemoteHosts : [];
}
