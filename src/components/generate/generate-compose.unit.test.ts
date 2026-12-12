import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { LocaleProvider } from '@/components/i18n/locale-provider';
import { GenerateCompose, type GenerateComposeProps } from './generate-compose';

// Provider logos are presentation only; keep the model rows renderable under SSR.
vi.mock('@/components/providers/provider-presentation', () => ({
  ProviderMark: () => createElement('span'),
}));

// The canvas owns polling; these tests cover its composition with the editor.
vi.mock('./generate-stage', () => ({
  GenerateStage: ({ generationId }: { generationId: string }) =>
    createElement('section', { 'data-test-generation': generationId }),
}));

function render(overrides: Partial<GenerateComposeProps> = {}) {
  const props: GenerateComposeProps = {
    projectId: 'project',
    mode: 'text-to-image',
    input: {
      draft: { images: [], mainKey: null, annotations: [], flash: null },
      rejections: [],
      blocker: null,
      maxImages: 0,
      onAddFiles: vi.fn(),
      onImageAction: vi.fn(),
      onFlashEnd: vi.fn(),
    },
    roleNote: true,
    onRoleNoteChange: vi.fn(),
    sessions: [],
    activeSessionId: '',
    sessionBusy: false,
    sessionError: null,
    hasConfiguredProviders: false,
    models: [],
    selectedKeys: new Set(),
    controls: {
      aspectRatios: [], qualities: [], maxCount: 0, canSetSeed: false, canSetNegativePrompt: false, maxImages: 0, resolution: null,
    },
    prompt: 'Keep this draft',
    aspectRatio: '',
    quality: '',
    resolution: '',
    count: 1,
    countInput: '1',
    seed: '',
    negativePrompt: '',
    formError: null,
    submissionError: null,
    submitting: false,
    currentGenerationId: null,
    currentSnapshot: null,
    onReceiveSnapshot: vi.fn(),
    onBackToCompose: vi.fn(),
    onSessionChange: vi.fn(),
    onCreateSession: vi.fn().mockResolvedValue(null),
    onRenameSession: vi.fn().mockResolvedValue(false),
    onSessionDeleted: vi.fn(),
    onPromptChange: vi.fn(),
    onToggleModel: vi.fn(),
    onAspectRatioChange: vi.fn(),
    onQualityChange: vi.fn(),
    onResolutionChange: vi.fn(),
    onCountChange: vi.fn(),
    onSeedChange: vi.fn(),
    onNegativePromptChange: vi.fn(),
    onClear: vi.fn(),
    onSubmit: vi.fn(),
    onSubmissionAction: vi.fn(),
    ...overrides,
  };
  return renderToStaticMarkup(
    createElement(LocaleProvider, null, createElement(GenerateCompose, props)),
  );
}

describe('unified generation workbench', () => {
  it('keeps the prompt, session and model controls beside an existing result', () => {
    const html = render({ currentGenerationId: 'generation-1' });
    expect(html).toContain('data-test-generation="generation-1"');
    expect(html).toContain('id="generation-prompt"');
    expect(html).toContain('Keep this draft');
    expect(html).toContain('<select');
    expect(html).toContain('/workspace/project/providers');
    expect(html).toContain('/workspace/project/models');
  });

  it('keeps both the prior result and draft visible during a new submission or error', () => {
    for (const state of [
      { submitting: true },
      { submissionError: { messageKey: 'generate.submitError', action: 'wait' } } as const,
    ]) {
      const html = render({ currentGenerationId: 'previous', ...state });
      expect(html).toContain('data-test-generation="previous"');
      expect(html).toContain('Keep this draft');
      expect(html).toContain('id="generation-prompt"');
    }
  });

  it('uses one count input without duplicate preset buttons and keeps range validation', () => {
    const html = render({
      controls: {
        aspectRatios: ['1:1'], qualities: [], maxCount: 4, canSetSeed: true, canSetNegativePrompt: false, maxImages: 0, resolution: null,
      },
      countInput: '5',
    });
    expect(html.match(/id="generation-count"/g)).toHaveLength(1);
    expect(html).toContain('max="4"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="generation-count-hint"');
    expect(html).not.toMatch(/<button\b[^>]*>[1-4]<\/button>/);
  });

  it('hides the quality control when the selected models share no tiers', () => {
    const html = render();
    expect(html).not.toContain('质量');
  });

  it('offers shared quality tiers and warns only on the costly ones', () => {
    const controls = {
      aspectRatios: ['1:1'],
      qualities: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
      maxCount: 4,
      canSetSeed: false,
      canSetNegativePrompt: false,
      maxImages: 0,
      resolution: null,
    };
    const calm = render({ controls, quality: 'high' });
    expect(calm).toContain('aria-label="质量"');
    for (const label of ['自动', '低', '中', '高', '超高', '最高']) {
      expect(calm).toContain('>' + label + '</button>');
    }
    expect(calm).not.toContain('generation-quality-hint');

    const costly = render({ controls, quality: 'max' });
    expect(costly).toContain('id="generation-quality-hint"');
    expect(costly).toContain('role="status"');
    expect(costly).toContain('价格更贵');
  });

  it('offers shared size tiers with a default and warns about 8K', () => {
    const controls = {
      aspectRatios: ['1:1', '1:8', '8:1'],
      qualities: [],
      maxCount: 1,
      canSetSeed: false,
      canSetNegativePrompt: false,
      maxImages: 0,
      resolution: {
        optionKey: 'imageSize' as const,
        choices: ['1K', '2K', '4K', '8K'].map((value) => ({ value, label: value })),
      },
    };
    const calm = render({ controls, resolution: '' });
    expect(calm).toContain('aria-label="分辨率"');
    for (const label of ['默认', '1K', '2K', '4K', '8K']) {
      expect(calm).toContain('>' + label + '</button>');
    }
    expect(calm).not.toContain('generation-resolution-hint');

    const large = render({ controls, resolution: '8K' });
    expect(large).toContain('id="generation-resolution-hint"');
    expect(large).toContain('数十 MB');

    expect(render()).not.toContain('分辨率');
  });

  it('hides the seed input when a selected model cannot take one', () => {
    const controls = {
      aspectRatios: ['1:1'], qualities: [], maxCount: 1, canSetSeed: false,
      canSetNegativePrompt: false, maxImages: 0, resolution: null,
    };
    expect(render({ controls })).not.toContain('Seed');
    expect(render({ controls: { ...controls, canSetSeed: true } })).toContain('Seed');
  });

  it('tells same-name models apart by their provider', () => {
    const models = (['google', 'openrouter', 'zenmux', 'fal'] as const).map((provider, index) => ({
      target: { provider, model: 'nano-banana-3-' + index },
      providerName: ['Google AI Studio', 'OpenRouter', 'ZenMux', 'fal.ai'][index]!,
      displayName: 'Nano Banana 3',
      protocol: 'sync' as const,
      regionControl: false,
    }));
    const html = render({ models, hasConfiguredProviders: true });
    expect(html.match(/<strong>Nano Banana 3<\/strong>/g)).toHaveLength(4);
    for (const name of ['Google AI Studio', 'OpenRouter', 'ZenMux', 'fal.ai']) {
      expect(html).toContain('<small>' + name + '</small>');
    }
  });

  it('exposes an accessible resizer and no decorative dot in the idle title', () => {
    const html = render();
    expect(html).toContain('role="separator"');
    expect(html).toContain('aria-orientation="vertical"');
    expect(html).toContain('aria-valuenow="356"');
    expect(html).toContain('aria-controls=');
    expect(html).toContain('调整生成区宽度');
    expect(html).not.toContain('standbyDot');
  });

  it('renders an idle canvas without dropping the editor when a task is dismissed', () => {
    const html = render();
    expect(html).not.toContain('data-test-generation');
    expect(html).toContain('Keep this draft');
    expect(html).toContain('当前任务');
  });

  const ready = (key: string, number: number) => ({
    key, number, source: 'uploaded' as const, id: 'u-' + key, status: 'ready' as const,
    previewUrl: 'blob:' + key, storedUrl: '/api/uploads/u-' + key, width: 1, height: 1,
  });

  it('puts image cards inside the prompt box above the text in image-to-image', () => {
    const html = render({
      mode: 'image-to-image',
      input: {
        draft: {
          images: [ready('a', 1), { ...ready('b', 2), status: 'uploading' as const }],
          mainKey: 'a',
          annotations: [{ kind: 'point', x: 0.2, y: 0.2, comment: 'c' }],
          flash: null,
        },
        rejections: [{ fileName: 'IMG.HEIC', reason: 'format' }],
        blocker: { reason: 'uploading' },
        maxImages: 2,
        onAddFiles: vi.fn(),
        onImageAction: vi.fn(),
        onFlashEnd: vi.fn(),
      },
    });
    expect(html.indexOf('blob:a')).toBeLessThan(html.indexOf('id="generation-prompt"'));
    expect(html).toContain('插入图1');
    expect(html).toContain('1 条标注');
    expect(html).toContain('IMG.HEIC：不支持此格式');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('role="tooltip"');
    expect(html).toContain('等图片上传完');
    expect(html).toContain('2/2');
    expect(html).toContain('跟随主图');
    expect(html).toContain('角色说明');
    expect(html).not.toContain('原图');
  });

  it('announces each image number once, including unavailable and retry actions', () => {
    const html = render({
      mode: 'image-to-image',
      input: {
        draft: {
          images: [
            { ...ready('a', 3), status: 'unavailable' },
            { ...ready('b', 4), status: 'failed' },
          ],
          mainKey: 'a', annotations: [], flash: null,
        },
        rejections: [], blocker: null, maxImages: 2,
        onAddFiles: vi.fn(), onImageAction: vi.fn(), onFlashEnd: vi.fn(),
      },
    });
    expect(html).toContain('aria-label="查看图3 · 主图 · 已不可用"');
    expect(html).toContain('aria-label="图4 · 上传失败，点按重试"');
  });

  it('hides but keeps the cards in text-to-image, with no empty drop box', () => {
    const html = render({
      input: {
        draft: { images: [ready('a', 1)], mainKey: null, annotations: [], flash: null },
        rejections: [],
        blocker: null,
        maxImages: 0,
        onAddFiles: vi.fn(),
        onImageAction: vi.fn(),
        onFlashEnd: vi.fn(),
      },
    });
    expect(html).not.toContain('blob:a');
    expect(html).toContain('aria-label="添加图片"');
    expect(html).not.toContain('role="tooltip"');
    expect(html).not.toContain('跟随主图');
  });

  it('locks models without region control only in image-to-image while annotations exist', () => {
    const plain = {
      target: { provider: 'doubao' as const, model: 'seedream' },
      providerName: 'Doubao', displayName: 'Seedream', protocol: 'sync' as const, regionControl: false,
    };
    const annotated = (mode: 'text-to-image' | 'image-to-image') => render({
      mode,
      models: [plain],
      selectedKeys: new Set(['doubao:seedream']),
      input: {
        draft: {
          images: [ready('a', 1)],
          mainKey: 'a',
          annotations: [{ kind: 'point', x: 0.5, y: 0.5, comment: 'c' }],
          flash: null,
        },
        rejections: [],
        blocker: null,
        maxImages: 4,
        onAddFiles: vi.fn(),
        onImageAction: vi.fn(),
        onFlashEnd: vi.fn(),
      },
    });
    // Back in text-to-image the draft's annotations must not lock anything.
    const textHtml = annotated('text-to-image');
    expect(textHtml).not.toContain('data-disabled');
    expect(textHtml).not.toMatch(/<input type="checkbox"[^>]*disabled/);

    const imageHtml = annotated('image-to-image');
    expect(imageHtml).toContain('data-disabled="true"');
    expect(imageHtml).toMatch(/<input type="checkbox"[^>]*disabled/);
  });
});
