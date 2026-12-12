import {
  DEFAULT_MARKUP_COLOR,
  markerNumbers,
  normalizeAnnotationComment,
  type AnnotationSet,
  isHexColor,
  type PresetColor,
} from './contract';

const labels = { point: '点', box: '框选区域', brush: '画笔圈出的区域' } as const;
const colorNames: Record<PresetColor, string> = {
  red: '红色', orange: '橙色', blue: '蓝色', green: '绿色', black: '黑色', white: '白色',
};
const COLOR_MEANING = '笔迹标出了要修改的位置；提示词提到某种颜色时，指的就是这种颜色的笔迹。';

/**
 * Numbered marks get one line each, numbered like their badges. Plain brush
 * doodles carry no number: they are named once by colour, so a prompt such as
 * "把红色涂抹的地方换掉" can point at them.
 */
export function buildMarkupNote({ items }: AnnotationSet): string {
  if (!items.length) return '';
  const numbers = markerNumbers(items);
  const lines: string[] = [];
  const colors = new Set<string>();
  for (const [i, item] of items.entries()) {
    const number = numbers[i];
    if (number === null) {
      if (item.kind === 'brush') {
        const color = item.color ?? DEFAULT_MARKUP_COLOR;
        colors.add(isHexColor(color) ? color.toUpperCase() : colorNames[color]);
      }
      continue;
    }
    const label = `标记 ${number}（${labels[item.kind]}）`;
    const comment = normalizeAnnotationComment(item.comment ?? '');
    lines.push(comment ? label + '：' + comment : label);
  }
  const doodles = [...colors].join('、');
  if (!lines.length) return `标注说明：第 1 张图上用${doodles}画笔涂鸦做了标记，${COLOR_MEANING}`;
  return [
    '标注说明：第 1 张图上画了编号标记，对应的修改要求如下。',
    ...lines,
    ...(doodles ? [`另有${doodles}画笔涂鸦（没有编号），${COLOR_MEANING}`] : []),
  ].join('\n');
}
