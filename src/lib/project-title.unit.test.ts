import { describe, expect, it } from 'vitest';

import { PROJECT_TITLE_MAX_LENGTH, normalizeProjectTitle } from './project-title';

describe('normalizeProjectTitle', () => {
  it('trims a valid title', () => {
    expect(normalizeProjectTitle('  Summer  ')).toBe('Summer');
    expect(normalizeProjectTitle('a'.repeat(PROJECT_TITLE_MAX_LENGTH))).toHaveLength(160);
  });

  it('rejects blank, non-string and over-long titles', () => {
    expect(normalizeProjectTitle('')).toBeNull();
    expect(normalizeProjectTitle('   ')).toBeNull();
    expect(normalizeProjectTitle(undefined)).toBeNull();
    expect(normalizeProjectTitle(7)).toBeNull();
    expect(normalizeProjectTitle('a'.repeat(PROJECT_TITLE_MAX_LENGTH + 1))).toBeNull();
  });
});
