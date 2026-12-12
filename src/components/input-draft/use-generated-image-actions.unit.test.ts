import { describe, expect, it } from 'vitest';

import { ApiClientError } from '@/lib/web-client';

import { isExpiredImageError } from './use-generated-image-actions';

describe('generated image hand-over errors', () => {
  it('reports gone provider images as expired', () => {
    expect(isExpiredImageError(new ApiClientError('x', 410, 'REMOTE_IMAGE_EXPIRED', false))).toBe(true);
    expect(
      isExpiredImageError(new ApiClientError('x', 422, 'STORAGE_ERROR', false, undefined, undefined, {
        category: 'remote_http_rejected',
      })),
    ).toBe(true);
  });

  it('does not call a local disk failure or a retryable error expired', () => {
    expect(
      isExpiredImageError(new ApiClientError('x', 422, 'STORAGE_ERROR', false, undefined, undefined, {
        category: 'local_write_failed',
      })),
    ).toBe(false);
    expect(isExpiredImageError(new ApiClientError('x', 503, 'STORAGE_ERROR', true))).toBe(false);
    expect(isExpiredImageError(new Error('network'))).toBe(false);
  });
});
