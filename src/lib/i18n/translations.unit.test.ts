import { describe, expect, it } from 'vitest';

import { en, zhCN } from './translations';

describe('interface translations', () => {
  it('keeps Chinese and English dictionaries structurally aligned', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zhCN).sort());
  });

  it('does not ship empty interface messages', () => {
    expect(Object.values(zhCN).every((message) => message.trim().length > 0)).toBe(true);
    expect(Object.values(en).every((message) => message.trim().length > 0)).toBe(true);
  });

  it('never calls an image 原图: the interface only says 主图 and 参考图', () => {
    expect(Object.entries(zhCN).filter(([, message]) => message.includes('原图'))).toEqual([]);
  });

  it('prompts for a workspace name without an example title', () => {
    expect(zhCN['home.namePlaceholder']).toBe('输入工作区名称');
    expect(en['home.namePlaceholder']).toBe('Name your workspace');
    expect(zhCN['home.namePlaceholder']).not.toContain('例如');
  });
});
