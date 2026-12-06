import { expect, it } from 'vitest';
import { buildRoleNote } from './role-note';

const main = { role: 'main', number: 8 } as const;
const ref = { role: 'reference', number: 9 } as const;
const other = { role: 'reference', number: 3 } as const;

it.each([
  { inputs: [], expected: '' },
  { inputs: [main], expected: '第 1 张图是图8，是要修改的主图。' },
  { inputs: [main, ref], expected: '第 1 张图是图8，是要修改的主图；第 2 张图是图9，是参考图。' },
  { inputs: [main, ref, other], expected: '第 1 张图是图8，是要修改的主图；第 2–3 张图依次是图9、图3，是参考图。' },
  { inputs: [ref], expected: '第 1 张图是图9，是参考图。' },
  { inputs: [ref, other], expected: '第 1–2 张图依次是图9、图3，是参考图。' },
])('maps send order to original numbers: $expected', ({ inputs, expected }) => {
  expect(buildRoleNote(inputs)).toBe(expected);
});
