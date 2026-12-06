import { describe, it, expect, vi } from 'vitest';
import { GET as getProviders } from '../../src/app/api/providers/route';
import { hasCredential } from '../../src/lib/user-config';
import type { ProviderInfo } from '../../src/lib/providers/types';

vi.mock('../../src/lib/user-config', () => ({
  hasCredential: vi.fn(),
}));

describe('GET /api/providers', () => {
  it('returns enabled providers', async () => {
    vi.mocked(hasCredential).mockImplementation(key => key === 'FAL_KEY');
    const body: ProviderInfo[] = await getProviders().json();
    expect(body.map(provider => provider.id)).toEqual(['fal']);
  });

  it('returns input capabilities for Seedream without internal processing limits', async () => {
    vi.mocked(hasCredential).mockImplementation(key => key === 'ARK_API_KEY');
    const body: ProviderInfo[] = await getProviders().json();
    const models = body.find(provider => provider.id === 'doubao')!.models;
    expect(models.filter(m => m.imageInput).map(m => m.imageInput?.maxImages)).toEqual([14, 14, 14, 10, 10]);
    expect(JSON.stringify(body)).not.toContain('imageInputLimits');
  });
});
