import { FieldValidationError } from '../errors';
import type { GenerationInput, SubmitGenerationParams } from './types';

export function inputError(field: string, reason: string, inputNumber?: number) {
  return new FieldValidationError('Invalid generation input', { field, reason, inputNumber });
}

export function parseInputReferences(value: unknown): GenerationInput[] {
  if (!Array.isArray(value) || value.length > 64) throw inputError('inputs', 'invalid_list');
  const numbers = new Set<number>();
  const files = new Set<string>();
  let hasMain = false;
  return value.map((item): GenerationInput => {
    if (!item || typeof item !== 'object' || !Number.isSafeInteger(item.number) || item.number < 1) {
      throw inputError('number', 'positive_integer_required');
    }
    const { number, role, source, id } = item;
    if (Object.keys(item).some(k => !['number', 'role', 'source', 'id'].includes(k))) throw inputError('inputs', 'unknown_field', number);
    if (role !== 'main' && role !== 'reference') throw inputError('role', 'invalid', number);
    if (source !== 'generated' && source !== 'uploaded') throw inputError('source', 'invalid', number);
    if (typeof id !== 'string' || !id.trim() || /^data:/i.test(id)) throw inputError('id', 'invalid', number);
    if (numbers.has(number)) throw inputError('number', 'duplicate', number);
    if (files.has(source + ':' + id)) throw inputError('id', 'duplicate', number);
    if (role === 'main' && hasMain) throw inputError('role', 'multiple_main', number);
    numbers.add(number);
    files.add(source + ':' + id);
    if (role === 'main') hasMain = true;
    return { number, role, source, id };
  }).sort((a, b) => Number(b.role === 'main') - Number(a.role === 'main') || a.number - b.number);
}

export function submissionInputs(params: SubmitGenerationParams): GenerationInput[] {
  if (Object.hasOwn(params, 'referenceImages')) throw inputError('referenceImages', 'deprecated_use_inputs');
  if ('annotations' in params && (!Array.isArray(params.annotations) || params.annotations.length)) {
    throw inputError('annotations', 'annotations_not_supported_yet');
  }
  if (params.roleNote !== undefined && typeof params.roleNote !== 'boolean') throw inputError('roleNote', 'boolean_required');
  const inputs = parseInputReferences(params.inputs === undefined ? [] : params.inputs);
  if (params.mode === 'image-to-image' && !inputs.length) throw inputError('inputs', 'required');
  if (params.mode !== 'image-to-image' && inputs.length) throw inputError('inputs', 'mode_not_supported');
  return inputs;
}
