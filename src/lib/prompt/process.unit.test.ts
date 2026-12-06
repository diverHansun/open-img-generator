import { describe, it, expect } from 'vitest';
import { composeSentPrompt, process } from './process';

describe('prompt.process', () => {
  it('returns the input prompt unchanged in MVP', () => {
    const input = 'A cat wearing a space helmet';
    expect(process(input)).toBe(input);
  });

  it('handles empty prompt', () => {
    expect(process('')).toBe('');
  });
});

it('joins role, unmodified main prompt and annotations with blank lines', () => {
  const main = '  画星空。\n';
  expect(composeSentPrompt({ roleNote: '主图', main, annotationNote: '标注' }))
    .toBe('主图\n\n  画星空。\n\n\n标注');
  expect(composeSentPrompt({ main, annotationNote: '' })).toBe(main);
  expect(composeSentPrompt({ main: '', annotationNote: '标注' })).toBe('标注');
});
