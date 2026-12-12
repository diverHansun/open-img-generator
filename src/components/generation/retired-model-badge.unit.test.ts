import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { LocaleProvider } from '@/components/i18n/locale-provider';
import { en, zhCN } from '@/lib/i18n';

import { RetiredModelBadge } from './retired-model-badge';

function render(provider?: string, model?: string) {
  return renderToStaticMarkup(
    createElement(LocaleProvider, null, createElement(RetiredModelBadge, { provider, model })),
  );
}

describe('retired model badge', () => {
  it('marks only retired historical models', () => {
    expect(render('doubao', 'doubao-seedream-4-0-250828')).toContain('>已下线</small>');
    expect(render('zenmux', 'openai/gpt-image-1.5')).toContain('已下线');
    expect(render('fal', 'fal-ai/gpt-image-1.5')).toContain('已下线');
    expect(render('doubao', 'doubao-seedream-4-0-20260415')).toBe('');
    expect(render('google', 'gemini-nano-banana-3')).toBe('');
    expect(render(undefined, 'doubao-seedream-4-0-250828')).toBe('');
    expect(en['generation.modelRetired']).toBe('Retired');
    expect(zhCN['generation.modelRetired']).toBe('已下线');
  });
});
