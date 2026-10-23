import { describe, expect, it } from 'vitest';

import { resolveAuthGate } from './auth-gate';

describe('resolveAuthGate', () => {
  it('maps the session response onto gate states', async () => {
    const gate = (session: { authenticated: boolean; desktopOnly?: boolean }) =>
      resolveAuthGate({ getAuthSession: async () => session });

    await expect(gate({ authenticated: true })).resolves.toEqual({ state: 'authenticated' });
    await expect(gate({ authenticated: false })).resolves.toEqual({ state: 'unauthenticated' });
    await expect(gate({ authenticated: false, desktopOnly: true }))
      .resolves.toEqual({ state: 'desktop-only' });
  });
});
