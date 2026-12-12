import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { LocaleProvider } from '@/components/i18n/locale-provider';

import { toHex, toHsv, wheelPosition } from './color-wheel';
import { focusLeavesBubble } from './comment-bubble';
import { adjacentBrushColor, EditorPanel, handleMenuEscape, type EditorPanelProps } from './editor-panel';
import { BEFORE_KEY, type VersionCell } from './editor-state';
import { handleHistoryShortcut } from './image-editor';
import { VersionStrip } from './version-strip';

it('keeps the picker open when clicking its padding gives blur no related target', () => {
  const picker = { contains: vi.fn(() => false) };
  expect(focusLeavesBubble(picker, null)).toBe(false);
  expect(focusLeavesBubble(picker, {} as Node)).toBe(true);
});

it('consumes Escape outside the picker without stealing focus or dismissing the editor', () => {
  const picker = { contains: () => false, querySelector: vi.fn() };
  const close = vi.fn();
  const event = new Event('keydown', { cancelable: true });
  vi.stubGlobal('document', { activeElement: {} });
  try {
    handleMenuEscape(Object.assign(event, { key: 'Escape' }), picker, close);
    expect(event.defaultPrevented && event.cancelBubble).toBe(true);
    expect(close).toHaveBeenCalledOnce();
    expect(picker.querySelector).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('blocks both native and canvas undo/redo while confirmation is open', () => {
  const canvasAction = vi.fn();
  for (const metaKey of [true, false]) {
    for (const shiftKey of [true, false]) {
      const preventDefault = vi.fn();
      handleHistoryShortcut({
        key: shiftKey ? 'Z' : 'z', metaKey, ctrlKey: !metaKey, shiftKey, target: null, preventDefault,
      }, true, canvasAction);
      expect(preventDefault).toHaveBeenCalledOnce();
    }
  }
  expect(canvasAction).not.toHaveBeenCalled();
});

function panel(overrides: Partial<EditorPanelProps> = {}) {
  const props: EditorPanelProps = {
    showDone: false, tool: 'comment', brushColor: 'red', toolsEnabled: true, showHint: true, canUndo: false, canRedo: false,
    canClear: false, references: [], prompt: '', models: [], selectedKeys: new Set(), hasAnnotations: false,
    count: 1, maxCount: 4, aspectRatios: ['1:1'], aspectRatio: '', qualities: [], quality: '',
    blockReason: null, error: null, submitting: false,
    onToolChange: vi.fn(), onBrushColorChange: vi.fn(), onUndo: vi.fn(), onRedo: vi.fn(), onClear: vi.fn(), onDone: vi.fn(),
    onRemoveReference: vi.fn(), onPromptChange: vi.fn(), onToggleModel: vi.fn(), onCountChange: vi.fn(),
    onAspectRatioChange: vi.fn(), onQualityChange: vi.fn(), onSubmit: vi.fn(),
    ...overrides,
  };
  return renderToStaticMarkup(createElement(LocaleProvider, null, createElement(EditorPanel, props)));
}

const image = (id: string) => ({ id, url: `/api/images/${id}`, width: 1, height: 1, source: 'generated' as const });

describe('editor panel', () => {
  it('entry A has two tools, no 完成 and no references; Generate is the only solid button', () => {
    const html = panel();
    expect(html).toContain('aria-label="评论"');
    expect(html).toContain('aria-label="画笔"');
    expect(html).not.toContain('完成');
    expect(html).not.toContain('aria-label="参考图"');
    expect(html).toContain('点一下加评论，拖动框出区域');
    expect(html.match(/data-variant="primary"/g)).toHaveLength(1);
    expect(html).not.toContain('原图');
  });

  it('maps colour wheel gestures, brightness and the custom selection back to hex', () => {
    expect(toHex({ ...wheelPosition(0, -2), value: 1 })).toBe('#FF0000');
    expect(toHex({ ...wheelPosition(0, 1), value: 1 })).toBe('#00FFFF');
    expect(toHex({ ...wheelPosition(0, 0), value: 0.5 })).toBe('#808080');
    for (const hex of ['#EC4899', '#000000', '#FFFFFF', '#74AB39', '#345678'] as const) {
      expect(toHex(toHsv(hex))).toBe(hex);
    }
    const html = panel({ tool: 'brush', brushColor: '#EC4899' });
    expect(html).toContain('aria-label="自定义颜色"');
    expect(html).toContain('--custom:#EC4899');
    expect(panel()).not.toContain('自定义颜色');
  });

  it('cycles brush colours in both directions without consuming Tab', () => {
    for (const key of ['ArrowDown', 'ArrowRight']) expect(adjacentBrushColor('white', key)).toBe('red');
    for (const key of ['ArrowUp', 'ArrowLeft']) expect(adjacentBrushColor('red', key)).toBe('white');
    expect(adjacentBrushColor('blue', 'Tab')).toBeUndefined();
  });

  it('shows brush colours only with the brush, the chosen one checked, and a hint per tool', () => {
    expect(panel()).not.toContain('role="radiogroup"');
    const html = panel({ tool: 'brush', brushColor: 'blue' });
    expect(html).toContain('role="radiogroup" aria-label="画笔颜色"');
    const swatches = [...html.matchAll(/<button[^>]*role="radio"[^>]*>/g)].map(([tag]) => tag);
    expect(swatches.map((tag) => tag.match(/tabindex="(-?\d+)"/i)?.[1])).toEqual(['-1', '-1', '0', '-1', '-1', '-1']);
    expect(swatches.map((tag) => tag.match(/aria-label="([^"]+)"/)![1])).toEqual(['红色', '橙色', '蓝色', '绿色', '黑色', '白色']);
    expect(swatches.filter((tag) => tag.includes('aria-checked="true"'))).toEqual([expect.stringContaining('蓝色')]);
    expect(html).toContain('--swatch:#2563EB');
    expect(html).toContain('拖动自由涂鸦标记，可切换颜色');
    expect(html).not.toContain('点一下加评论');
    expect(html).not.toContain('原图');
    // No colours while the tools are unavailable.
    expect(panel({ tool: 'brush', toolsEnabled: false })).not.toContain('role="radiogroup"');
  });

  it('entry B shows 完成 and its numbered references with ×', () => {
    const html = panel({ showDone: true, references: [{ key: 'a', number: 1, url: 'blob:a' }] });
    expect(html).toContain('完成');
    expect(html).toContain('aria-label="移除图1"');
  });

  it('marks a reference the server rejected the way its prompt-box card is marked', () => {
    const html = panel({
      showDone: true,
      references: [
        { key: 'a', number: 1, url: 'blob:a', unavailable: true },
        { key: 'b', number: 2, url: 'blob:b' },
      ],
    });
    expect(html.match(/data-status="unavailable"/g)).toHaveLength(1);
    expect(html).toContain('title="图1 已不可用，请移除或换一张"');
    expect(html.match(/>!</g)).toHaveLength(1);
    expect(html).not.toContain('图2 已不可用');
  });

  it('greys the tools with one short reason when no selected model can follow annotations', () => {
    const html = panel({ toolsEnabled: false });
    expect(html).toContain('所选模型不支持标注');
    expect(html).not.toContain('点一下加评论');
    expect(html.match(/所选模型不支持标注/g)).toHaveLength(1);
  });

  it('explains a blocked Generate only in its tooltip', () => {
    const html = panel({ blockReason: '先写下要改什么' });
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('role="tooltip"');
  });
});

describe('version strip', () => {
  const render = (cells: VersionCell[], currentKey = BEFORE_KEY) =>
    renderToStaticMarkup(
      createElement(LocaleProvider, null, createElement(VersionStrip, { cells, currentKey, narrow: false, onSelect: vi.fn(), onRestore: vi.fn() })),
    );

  it('stays hidden until something was generated', () => {
    expect(render([{ kind: 'image', key: BEFORE_KEY, image: image('b'), generationId: null }])).toBe('');
  });

  it('puts 修改前 first, marks the current version and keeps a failure popover closed until asked', () => {
    const html = render([
      { kind: 'image', key: BEFORE_KEY, image: image('b'), generationId: null },
      { kind: 'image', key: 'r1', image: image('r1'), generationId: 'g1' },
      { kind: 'pending', key: 'p', generationId: 'g2' },
      { kind: 'failed', key: 'f', generationId: 'g3', error: { code: 'ANNOTATION_INVALID', message: 'x', retryable: false, annotationNumber: 2 }, restorable: true },
    ], 'r1');
    expect(html.indexOf('修改前')).toBeLessThan(html.indexOf('版本 1'));
    expect(html).toMatch(/aria-label="版本 1" aria-current="true"/);
    expect(html).toContain('aria-label="生成中"');
    // The failed cell is a real button; its popover (reason, 恢复标注) opens on hover or focus.
    expect(html).toMatch(/<button[^>]*aria-label="生成失败"[^>]*aria-expanded="false"/);
    expect(html).not.toContain('role="tooltip"');
    expect(html).not.toContain('恢复标注');
    expect(html).not.toContain('原图');
  });
});
