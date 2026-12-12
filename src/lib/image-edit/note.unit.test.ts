import { expect, it } from 'vitest';
import { makeAnnotationSet } from '../../../tests/factories';
import { createRequestSnapshot } from '../job-engine/request-snapshot';
import { composeSentPrompt } from '../prompt';
import type { Annotation } from './contract';
import { buildMarkupNote } from './note';
import { validateAnnotations } from './validate';

it('NOTE-1, NOTE-3 numbers the marks with badges and names a plain brush by colour', () => {
  expect(buildMarkupNote(makeAnnotationSet())).toBe([
    '标注说明：第 1 张图上画了编号标记，对应的修改要求如下。',
    '标记 1（点）：把杯子换成红色',
    '标记 2（框选区域）：去掉这行文字',
    '另有红色画笔涂鸦（没有编号），笔迹标出了要修改的位置；提示词提到某种颜色时，指的就是这种颜色的笔迹。',
  ].join('\n'));
  expect(buildMarkupNote({ version: 1, items: [] })).toBe('');
});

it('NOTE-5 lists doodle colours once in drawing order and numbers only badged marks', () => {
  const doodle = (color?: 'blue' | 'white' | 'red' | `#${string}`): Annotation =>
    ({ kind: 'brush', strokeWidth: 0.008, ...(color ? { color } : {}), strokes: [{ points: [0.1, 0.1] }] });
  expect(buildMarkupNote({ version: 1, items: [doodle('blue'), doodle('white'), doodle('blue')] })).toBe(
    '标注说明：第 1 张图上用蓝色、白色画笔涂鸦做了标记，笔迹标出了要修改的位置；提示词提到某种颜色时，指的就是这种颜色的笔迹。',
  );
  expect(buildMarkupNote({ version: 1, items: [doodle('#ec4899'), doodle('#EC4899'), doodle('blue')] }))
    .toContain('用#EC4899、蓝色画笔涂鸦');
  const [point] = makeAnnotationSet().items;
  expect(buildMarkupNote({ version: 1, items: [doodle('blue'), point, { ...doodle(), comment: '旧的带评论画笔' }, doodle()] }))
    .toBe([
      '标注说明：第 1 张图上画了编号标记，对应的修改要求如下。',
      '标记 1（点）：把杯子换成红色',
      '标记 2（画笔圈出的区域）：旧的带评论画笔',
      '另有蓝色、红色画笔涂鸦（没有编号），笔迹标出了要修改的位置；提示词提到某种颜色时，指的就是这种颜色的笔迹。',
    ].join('\n'));
});

it('NOTE-2 keeps one line per mark and preserves internal whitespace and emoji', () => {
  const annotations = makeAnnotationSet();
  annotations.items[2].comment = ' \t杯\r\n变红\n🥤\r好\u2028看\u2029！  OK\t ';
  expect(buildMarkupNote(annotations).split('\n').slice(3)).toEqual(['标记 3（画笔圈出的区域）：杯 变红 🥤 好 看 ！  OK']);
});

it('NOTE-4 composes the longest allowed prompt and comments within the snapshot limits', () => {
  const point = makeAnnotationSet().items[0];
  const items = Array.from({ length: 20 }, () => ({ ...point, comment: '杯'.repeat(200) }));
  const annotations = validateAnnotations({ version: 1, items })!;
  const annotationNote = buildMarkupNote(annotations);
  const roleNote = '第 1 张图是主图。';
  const main = '改'.repeat(16_000);
  const prompt = composeSentPrompt({ roleNote, main, annotationNote });
  expect(prompt).toBe(roleNote + '\n\n' + main + '\n\n' + annotationNote);
  expect(JSON.parse(createRequestSnapshot({ prompt, count: 1 })).prompt).toBe(prompt);
});
