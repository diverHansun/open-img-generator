import { describe, expect, it } from 'vitest';

import { buildMarkupSvg } from '@/lib/image-edit/markup/svg';

import { markupLayer } from './markup-overlay';

describe('markup overlay', () => {
  it('draws exactly what the server rasterizes, minus the root element', () => {
    const items = [
      { kind: 'point' as const, x: 0.2, y: 0.3, comment: '<script>never drawn</script>' },
      { kind: 'box' as const, x: 0.1, y: 0.1, width: 0.5, height: 0.4, comment: 'b' },
      { kind: 'brush' as const, strokeWidth: 0.008, color: 'green' as const, strokes: [{ points: [0.6, 0.6, 0.8, 0.7] }] },
    ];
    const layer = markupLayer(items, { width: 800, height: 600 });
    const server = buildMarkupSvg({ version: 1, items }, { width: 800, height: 600 });
    expect(server).toContain(layer);
    expect(layer).not.toContain('<svg');
    expect(layer).not.toContain('script');
    expect(layer).toContain('stroke="#16A34A"');
    expect(layer).toContain('fill="#2563EB" fill-opacity="0.08"');
    expect(layer).toContain('fill="#2563EB" stroke="#FFFFFF"');
  });

  it('never writes an unknown colour into the SVG, even from unvalidated draft data', () => {
    const items = [{ kind: 'brush', strokeWidth: 0.008, color: '"/><script>x</script>', strokes: [{ points: [0.5, 0.5] }] }];
    const layer = markupLayer(items as never, { width: 100, height: 100 });
    expect(layer).not.toContain('script');
    expect(layer).toContain('stroke="#E53935"');
  });

  it('shows custom colours on the read-only layer with a dark outline for pale strokes', () => {
    const layer = markupLayer([{ kind: 'brush', strokeWidth: 0.01, color: '#FFFAEB', strokes: [{ points: [0.5, 0.5] }] }],
      { width: 400, height: 400 });
    expect(layer).toContain('stroke="#FFFAEB"');
    expect(layer).toContain('stroke="#52525B"');
    expect(layer).not.toContain('<circle');
  });

  it('draws nothing without annotations', () => {
    expect(markupLayer([], { width: 10, height: 10 })).toBe('');
  });
});
