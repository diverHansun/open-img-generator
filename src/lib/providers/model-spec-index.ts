import { doubaoModelSpecs } from './capabilities/doubao';
import { falModelSpecs } from './capabilities/fal';
import { qwenModelSpecs } from './capabilities/qwen';
import { siliconflowModelSpecs } from './capabilities/siliconflow';
import { zenmuxModelSpecs } from './capabilities/zenmux';
import { openaiModelSpecs } from './capabilities/openai';
import { xaiModelSpecs } from './capabilities/xai';
import { googleModelSpecs } from './capabilities/google';
import { openrouterModelSpecs } from './capabilities/openrouter';
import type { ProviderModelSpec } from './model-spec';
import type { ProviderId } from './types';

const MODEL_SPECS_BY_PROVIDER: Readonly<
  Record<ProviderId, ReadonlyMap<string, ProviderModelSpec<unknown>>>
> = {
  doubao: doubaoModelSpecs,
  fal: falModelSpecs,
  qwen: qwenModelSpecs,
  siliconflow: siliconflowModelSpecs,
  zenmux: zenmuxModelSpecs,
  openai: openaiModelSpecs,
  google: googleModelSpecs,
  xai: xaiModelSpecs,
  openrouter: openrouterModelSpecs,
};

export function getModelSpec(provider: ProviderId, model: string): ProviderModelSpec<unknown> | undefined {
  return MODEL_SPECS_BY_PROVIDER[provider]?.get(model);
}

export function providerImageMaxBytes(provider: ProviderId, model: string): number | undefined {
  return getModelSpec(provider, model)?.imageOutput?.maxBytes;
}
