import { describe, expect, it } from 'vitest';

import {
  HOME_ROUTE,
  generateRoute,
  parseGenerateMode,
  providerDetailRoute,
  workspaceRoute,
} from './routes';

describe('frontend route builders', () => {
  it('keeps the home route stable', () => {
    expect(HOME_ROUTE).toBe('/');
  });

  it('encodes the project identity before appending a workspace section', () => {
    expect(workspaceRoute('project/one', 'generate')).toBe(
      '/workspace/project%2Fone/generate',
    );
  });

  it('encodes project and provider identities independently', () => {
    expect(providerDetailRoute('project/one', 'provider two')).toBe(
      '/workspace/project%2Fone/providers/provider%20two',
    );
  });

  it('keeps text-to-image out of the generate URL and preserves the current task', () => {
    expect(generateRoute('p')).toBe('/workspace/p/generate');
    expect(generateRoute('p', { mode: 'text-to-image', generationId: 'g' })).toBe(
      '/workspace/p/generate?generation=g',
    );
    expect(generateRoute('p', { mode: 'image-to-image', generationId: 'g' })).toBe(
      '/workspace/p/generate?generation=g&mode=image-to-image',
    );
  });

  it('reads unknown modes as text-to-image', () => {
    expect(parseGenerateMode('image-to-image')).toBe('image-to-image');
    expect(parseGenerateMode('video')).toBe('text-to-image');
    expect(parseGenerateMode(null)).toBe('text-to-image');
  });
});
