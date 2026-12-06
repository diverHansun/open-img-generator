import { normalizeAnnotationComment, type AnnotationSet } from './contract';

const labels = { point: '点', box: '框选区域', brush: '画笔圈出的区域' } as const;

export function buildMarkupNote({ items }: AnnotationSet): string {
  if (!items.length) return '';
  const lines = items.map((item, i) => {
    const label = `标记 ${i + 1}（${labels[item.kind]}）`;
    const comment = normalizeAnnotationComment(item.comment ?? '');
    return comment ? label + '：' + comment : label;
  });
  return ['标注说明：第 1 张图上画了编号标记，对应的修改要求如下。', ...lines].join('\n');
}
