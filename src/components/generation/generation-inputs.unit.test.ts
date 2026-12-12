import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { LocaleProvider } from '@/components/i18n/locale-provider';
import type { GenerationView } from '@/lib/web-client';

import { GenerationInputs, groupSentPrompts } from './generation-inputs';

const job = (model: string, sentPrompt?: string): GenerationView['jobs'][number] => ({
  id: model, provider: 'openai', model, status: 'completed', sentPrompt,
});

function render(view: Pick<GenerationView, 'inputs' | 'annotations' | 'jobs'>) {
  return renderToStaticMarkup(createElement(LocaleProvider, null, createElement(GenerationInputs, { view })));
}

describe('generation inputs', () => {
  it('shows one sent prompt when every model received the same text', () => {
    expect(groupSentPrompts([job('a', 'same'), job('b', 'same'), job('c')])).toEqual([
      { text: 'same', models: ['a', 'b'] },
    ]);
    expect(groupSentPrompts([job('a', 'one'), job('b', 'two')])).toHaveLength(2);
  });

  it('has no inputs section for text-to-image generations', () => {
    expect(render({ inputs: [], jobs: [job('a', 'p')] })).toBe('');
  });

  it('keeps number and role for deleted inputs and highlights the image a job could not use', () => {
    const html = render({
      inputs: [
        { number: 2, role: 'main', source: 'uploaded', id: null, url: null, width: null, height: null, removed: true },
        { number: 1, role: 'reference', source: 'generated', id: 'i', url: '/api/images/i', width: 1, height: 1, removed: false },
      ],
      annotations: { version: 1, items: [{ kind: 'point', x: 0.1, y: 0.1, comment: 'c' }] },
      jobs: [{ ...job('a', 'sent'), status: 'failed', error: { code: 'INPUT_IMAGE_UNAVAILABLE', message: 'x', retryable: false, inputNumber: 2 } }],
    });
    expect(html.indexOf('图1')).toBeLessThan(html.indexOf('图2'));
    expect(html).toContain('图2 · 主图 · 已删除');
    expect(html).toContain('data-failed="true"');
    expect(html).toContain('1 条标注');
    expect(html).toContain('实际发送的提示词');
    expect(html).not.toContain('<details open');
    expect(html).not.toContain('原图');
  });

  it('opens only the annotated main image with its markup, read only', () => {
    const html = render({
      inputs: [
        { number: 1, role: 'reference', source: 'uploaded', id: 'r', url: '/api/uploads/r', width: 1, height: 1, removed: false },
        { number: 2, role: 'main', source: 'uploaded', id: 'm', url: '/api/uploads/m', width: 1, height: 1, removed: false },
      ],
      annotations: { version: 1, items: [{ kind: 'point', x: 0.1, y: 0.1, comment: 'c' }] },
      jobs: [job('a', 'sent')],
    });
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain('aria-label="图2 · 主图 · 1 条标注"');
    // Without annotations nothing opens from here.
    expect(render({
      inputs: [{ number: 1, role: 'main', source: 'uploaded', id: 'm', url: '/api/uploads/m', width: 1, height: 1, removed: false }],
      jobs: [job('a', 'sent')],
    })).not.toContain('<button');
  });
});
