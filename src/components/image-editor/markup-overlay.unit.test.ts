import { describe, expect, it } from 'vitest';

import { buildMarkupSvg } from '@/lib/image-edit/markup/svg';

import { markupLayer } from './markup-overlay';

describe('markup overlay', () => {
  it('draws exactly what the server rasterizes, minus the root element', () => {
    const items = [
      { kind: 'point' as const, x: 0.2, y: 0.3, comment: '<script>never drawn</script>' },
      { kind: 'box' as const, x: 0.1, y: 0.1, width: 0.5, height: 0.4, comment: 'b' },
    ];
    const layer = markupLayer(items, { width: 800, height: 600 });
    const server = buildMarkupSvg({ version: 1, items }, { width: 800, height: 600 });
    expect(server).toContain(layer);
    expect(layer).not.toContain('<svg');
    expect(layer).not.toContain('script');
  });

  it('draws nothing without annotations', () => {
    expect(markupLayer([], { width: 10, height: 10 })).toBe('');
  });
});
