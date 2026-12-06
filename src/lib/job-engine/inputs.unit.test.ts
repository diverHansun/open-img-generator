import { expect, it } from 'vitest';
import { closestAspectRatio } from './inputs';

it('follows oriented dimensions per model and breaks log-distance ties in declaration order', () => {
  for (const [width, height, expected] of [[20, 10, '2:1'], [10, 20, '1:2'], [10, 10, '1:1']] as const) {
    expect(closestAspectRatio({ width, height }, ['1:2','1:1','2:1'])).toBe(expected);
    expect(closestAspectRatio({ width, height }, [])).toBeUndefined();
  }
  expect(closestAspectRatio(undefined, ['1:1'])).toBeUndefined();
  expect(closestAspectRatio({ width: 2, height: 1 }, ['4:1','1:1'])).toBe('4:1');
});
