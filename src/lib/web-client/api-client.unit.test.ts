import { describe, expect, it, vi } from 'vitest';

import { ApiClientError, createApiClient } from './api-client';

const CLIENT_REQUEST_ID = '15a6fecc-4f40-4ed2-8f51-353423be9af1';

describe('web API client', () => {
  it('reads backend health through the same typed client as generation calls', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ status: 'ok', enabledProviders: ['fal'], db: 'ok' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const client = createApiClient(fetcher as typeof fetch);

    await expect(client.getHealth()).resolves.toEqual({
      status: 'ok',
      enabledProviders: ['fal'],
      db: 'ok',
    });
    expect(fetcher).toHaveBeenCalledWith('/api/health', undefined);
  });

  it('uploads input image bytes as an octet stream scoped to the project', async () => {
    const view = { id: 'u1', url: '/api/uploads/u1', width: 4, height: 3, sizeBytes: 9, contentType: 'image/png' };
    const fetcher = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(view), { status: 201, headers: { 'Content-Type': 'application/json' } }),
    );
    const client = createApiClient(fetcher as typeof fetch);
    const file = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });

    await expect(client.uploadImage('project one', file)).resolves.toEqual(view);
    expect(fetcher).toHaveBeenCalledWith('/api/uploads?projectId=project+one', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
      signal: undefined,
    });
  });

  it('keeps upload rejections typed so the card can explain format and size', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported image format', retryable: false } }),
        { status: 415, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const client = createApiClient(fetcher as typeof fetch);

    await expect(client.uploadImage('p', new Blob([]))).rejects.toMatchObject({
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    });
  });

  it('reads and updates the local settings through the typed client', async () => {
    const payload = {
      settings: { imageRetentionDays: null },
      localData: {
        storageDirectory: 'images/',
        mediaBytes: 4,
        databaseBytes: 2,
        logBytes: 3,
        totalBytes: 9,
      },
      webCapabilities: { managesDownloadLocation: false, canOpenDataDirectory: false },
      app: { version: '0.1.0', license: 'Apache-2.0' },
    };
    const response = () => new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    const fetcher = vi.fn().mockImplementation(response);
    const client = createApiClient(fetcher as typeof fetch);

    await expect(client.getAppSettings()).resolves.toEqual(payload);
    await expect(client.updateAppSettings({ imageRetentionDays: 7 })).resolves.toEqual(payload);
    expect(fetcher).toHaveBeenLastCalledWith('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageRetentionDays: 7 }),
    });
  });

  it('preserves API validation messages for the workbench error state', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Unsupported aspect ratio' }), {
        status: 400,
        statusText: 'Bad Request',
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const client = createApiClient(fetcher as typeof fetch);

    await expect(client.submitGeneration({
      clientRequestId: CLIENT_REQUEST_ID,
      prompt: 'A cat',
      targets: [],
      sessionId: 'session-1',
    })).rejects.toEqual(
      new ApiClientError('Unsupported aspect ratio', 400),
    );
  });

  it('uses code and retryability from structured API errors without breaking legacy errors', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'CREDENTIAL_MANAGED_BY_ENV',
            message: 'This credential is environment-owned.',
            retryable: false,
          },
        }),
        { status: 409, statusText: 'Conflict' },
      ),
    );
    const client = createApiClient(fetcher as typeof fetch);

    await expect(client.saveProviderCredential('fal', 'draft-secret')).rejects.toEqual(
      new ApiClientError(
        'This credential is environment-owned.',
        409,
        'CREDENTIAL_MANAGED_BY_ENV',
        false,
      ),
    );
  });

  it('preserves the server-approved storage diagnostic for the retry decision', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'STORAGE_ERROR',
            message: 'Unable to save the image locally',
            retryable: true,
            details: { category: 'remote_download_failed', hostname: 'cdn.example.test' },
          },
        }),
        { status: 503, statusText: 'Service Unavailable' },
      ),
    );
    const client = createApiClient(fetcher as typeof fetch);

    await expect(client.addFavorite('image-1')).rejects.toMatchObject({
      code: 'STORAGE_ERROR',
      retryable: true,
      details: { category: 'remote_download_failed', hostname: 'cdn.example.test' },
    });
  });

  it('relays browser-fetched bytes and retries the favorite in the same click after a server CDN failure', async () => {
    const imageBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const favorite = {
      favoriteId: 'favorite-1',
      imageId: 'image-1',
      url: '/api/images/image-1',
      delivery: 'managed',
      availability: 'available',
    };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: {
          code: 'STORAGE_ERROR',
          message: 'Unable to save the image locally',
          retryable: true,
          details: { category: 'remote_download_failed' },
        },
      }), { status: 503 }))
      .mockResolvedValueOnce(new Response(imageBytes, { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(favorite), { status: 200 }));
    const client = createApiClient(fetcher as typeof fetch);

    await expect(client.addFavoriteWithBrowserFallback('image-1')).resolves.toEqual(favorite);
    expect(fetcher).toHaveBeenNthCalledWith(2, '/api/images/image-1', undefined);
    expect(fetcher).toHaveBeenNthCalledWith(3, '/api/images/image-1/pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: expect.any(ArrayBuffer),
    });
    expect(fetcher).toHaveBeenNthCalledWith(4, '/api/favorites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageId: 'image-1' }),
    });
  });

  it('uses the browser fallback for a non-retryable Fake-IP policy rejection', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: {
          code: 'STORAGE_ERROR',
          message: 'Unable to save the image locally',
          retryable: false,
          details: { category: 'proxy_mapping_not_trusted' },
        },
      }), { status: 422 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ imageId: 'image-fake-ip' }), { status: 200 }));
    const client = createApiClient(fetcher as typeof fetch);

    await expect(client.addFavoriteWithBrowserFallback('image-fake-ip')).resolves.toEqual({
      imageId: 'image-fake-ip',
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('uses the browser fallback when storage is retryable even if its category is not allow-listed', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: {
          code: 'STORAGE_ERROR',
          message: 'Unable to save the image locally',
          retryable: true,
          details: { category: 'remote_http_rejected' },
        },
      }), { status: 503 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ imageId: 'image-http-5xx' }), { status: 200 }));
    const client = createApiClient(fetcher as typeof fetch);

    await expect(client.addFavoriteWithBrowserFallback('image-http-5xx')).resolves.toEqual({
      imageId: 'image-http-5xx',
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('marks an unavailable browser relay as a non-retryable storage failure', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: {
          code: 'STORAGE_ERROR',
          message: 'Unable to save the image locally',
          retryable: true,
          details: { category: 'remote_download_failed' },
        },
      }), { status: 503 }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const client = createApiClient(fetcher as typeof fetch);

    await expect(client.addFavoriteWithBrowserFallback('image-cors')).rejects.toMatchObject({
      code: 'STORAGE_ERROR',
      retryable: false,
    });
  });

  it('refuses a browser relay above the middleware-safe cap without uploading truncated bytes', async () => {
    const storageFailure = () => new Response(JSON.stringify({
      error: {
        code: 'STORAGE_ERROR',
        message: 'Unable to save the image locally',
        retryable: true,
        details: { category: 'remote_dns_failed' },
      },
    }), { status: 503 });
    const fetcher = vi.fn()
      .mockResolvedValueOnce(storageFailure())
      .mockResolvedValueOnce(new Response(new Uint8Array(4), {
        status: 200,
        headers: { 'content-length': String(25 * 1024 * 1024 + 1) },
      }));
    const client = createApiClient(fetcher as typeof fetch);

    await expect(client.pinImage('image-8k')).rejects.toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
      retryable: false,
    });
    // The server pin and the browser read ran; nothing was posted back.
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('prefers a valid body request ID and parses delta-seconds Retry-After', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'RATE_LIMITED',
            message: 'Please wait.',
            retryable: true,
            requestId: 'body-request-1',
          },
        }),
        {
          status: 429,
          headers: {
            'X-Request-Id': 'header-request-2',
            'Retry-After': '9',
          },
        },
      ),
    );
    const client = createApiClient(fetcher as typeof fetch);

    await expect(
      client.submitGeneration({
        clientRequestId: CLIENT_REQUEST_ID,
        prompt: 'A cat',
        targets: [],
        sessionId: 'session-1',
      }),
    ).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      retryable: true,
      requestId: 'body-request-1',
      retryAfterMs: 9_000,
    });
  });

  it('sends the durable client request id in both body and Idempotency-Key', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'generation-1',
          status: 'pending',
          replayed: false,
          links: { self: '/api/generations/generation-1' },
        }),
        { status: 202, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const client = createApiClient(fetcher as typeof fetch);

    await expect(
      client.submitGeneration({
        clientRequestId: CLIENT_REQUEST_ID,
        prompt: 'A cat',
        targets: [],
        sessionId: 'session-1',
      }),
    ).resolves.toMatchObject({ id: 'generation-1', replayed: false });

    expect(fetcher).toHaveBeenCalledWith('/api/generations', expect.objectContaining({
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': CLIENT_REQUEST_ID,
      },
      body: JSON.stringify({
        clientRequestId: CLIENT_REQUEST_ID,
        prompt: 'A cat',
        targets: [],
        sessionId: 'session-1',
      }),
      signal: expect.any(AbortSignal),
    }));
  });

  it('aborts a generation detail request after its deadline', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      }),
    );
    const client = createApiClient(fetcher as typeof fetch);
    const request = client.getGenerationById('generation-1');
    const rejection = expect(request).rejects.toThrow('aborted');

    try {
      await vi.advanceTimersByTimeAsync(15_000);
      await rejection;
    } finally {
      vi.useRealTimers();
    }
  });

  it('falls back to a safe header request ID and caps HTTP-date Retry-After', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-20T00:00:00.000Z'));
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'DATABASE_UNAVAILABLE',
            message: 'Unavailable',
            retryable: true,
            requestId: 'contains spaces',
          },
        }),
        {
          status: 503,
          headers: {
            'X-Request-Id': 'safe-header-id',
            'Retry-After': 'Mon, 20 Jul 2026 00:30:00 GMT',
          },
        },
      ),
    );
    const client = createApiClient(fetcher as typeof fetch);

    try {
      await expect(client.getHealth()).rejects.toMatchObject({
        requestId: 'safe-header-id',
        retryAfterMs: 300_000,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores invalid request and Retry-After headers for legacy errors', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Bad request' }), {
        status: 400,
        headers: {
          'X-Request-Id': 'bad header',
          'Retry-After': 'later',
        },
      }),
    );
    const client = createApiClient(fetcher as typeof fetch);

    await expect(client.getHealth()).rejects.toMatchObject({
      message: 'Bad request',
      requestId: undefined,
      retryAfterMs: undefined,
    });
  });

  it('preserves structured authentication errors for project deletion', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'AUTHENTICATION_REQUIRED',
            message: 'Authentication required',
            retryable: false,
          },
        }),
        { status: 401, statusText: 'Unauthorized' },
      ),
    );
    const client = createApiClient(fetcher as typeof fetch);

    await expect(client.deleteProject('project/one')).rejects.toEqual(
      new ApiClientError('Authentication required', 401, 'AUTHENTICATION_REQUIRED', false),
    );
    expect(fetcher).toHaveBeenCalledWith('/api/projects/project%2Fone', {
      method: 'DELETE',
    });
  });

  it('renames a project with a JSON PATCH to its encoded path', async () => {
    const renamed = {
      id: 'project/one',
      title: 'Renamed',
      createdAt: '2026-07-16T00:00:00.000Z',
      updatedAt: '2026-07-16T01:00:00.000Z',
    };
    const fetcher = vi.fn().mockResolvedValue(Response.json(renamed));
    const client = createApiClient(fetcher as typeof fetch);

    await expect(client.updateProject('project/one', 'Renamed')).resolves.toEqual(renamed);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe('/api/projects/project%2Fone');
    expect(init).toMatchObject({ method: 'PATCH' });
    expect(JSON.parse(init.body as string)).toEqual({ title: 'Renamed' });
  });

  it('sends an explicit JSON body when deleting a generation', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const client = createApiClient(fetcher as typeof fetch);

    await client.deleteGeneration('generation/one');
    await client.deleteGeneration('generation/two', { confirmUnknownOutcome: true });

    expect(fetcher).toHaveBeenNthCalledWith(1, '/api/generations/generation%2Fone', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmUnknownOutcome: false }),
    });
    expect(fetcher).toHaveBeenNthCalledWith(2, '/api/generations/generation%2Ftwo', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmUnknownOutcome: true }),
    });
  });

  it('encodes project-scoped sessions and read-only history queries', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ items: [], nextCursor: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    const client = createApiClient(fetcher as typeof fetch);

    await client.listSessions('project/one');
    await client.listGenerations({ sessionId: 'session one', limit: 10 });

    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      '/api/projects/project%2Fone/sessions',
      undefined,
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      '/api/generations?sessionId=session+one&limit=10',
      undefined,
    );
  });

  it('wires auth bootstrap and generation cancellation without changing list semantics', async () => {
    const view = {
      id: 'gen-1',
      sessionId: 'session-1',
      projectId: 'project-1',
      prompt: 'A cat',
      status: 'cancelled',
      createdAt: '2026-07-16T00:00:00.000Z',
      updatedAt: '2026-07-16T00:00:00.000Z',
      jobs: [],
      images: [],
    };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ authenticated: true }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(view), { status: 200 }));
    const client = createApiClient(fetcher as typeof fetch);

    await expect(client.getAuthSession()).resolves.toEqual({ authenticated: true });
    await expect(client.cancelGeneration('gen/1')).resolves.toEqual(view);
    expect(fetcher).toHaveBeenNthCalledWith(2, '/api/generations/gen%2F1/cancel', expect.objectContaining({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      signal: expect.any(AbortSignal),
    }));
  });

  it('encodes the new workspace, History, Gallery and Provider contract methods', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'session-1' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ groups: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }));
    const client = createApiClient(fetcher as typeof fetch);

    await client.listProjectSummaries();
    await client.ensureInitialSession('project/one');
    await client.getProjectHistory('project/one', {
      page: 2,
      sessionLimit: 5,
      generationLimit: 10,
    });
    await client.listFavorites({
      projectId: 'project one',
      provider: 'qwen',
      cursor: 'next cursor',
      sort: 'newest',
    });
    await client.listProviderConfigurations();

    expect(fetcher).toHaveBeenNthCalledWith(1, '/api/project-summaries', undefined);
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      '/api/projects/project%2Fone/sessions/initial',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      3,
      '/api/projects/project%2Fone/history?page=2&sessionLimit=5&generationLimit=10',
      undefined,
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      4,
      '/api/favorites?projectId=project+one&provider=qwen&cursor=next+cursor&sort=newest',
      undefined,
    );
    expect(fetcher).toHaveBeenNthCalledWith(5, '/api/provider-configurations', undefined);
  });

  it('forwards AbortSignal through every page-level read', async () => {
    const fetcher = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const client = createApiClient(fetcher as typeof fetch);
    const signal = new AbortController().signal;

    await client.getAuthSession({ signal });
    await client.getHealth({ signal });
    await client.listProviders({ signal });
    await client.getGeneration('/api/generations/gen-1', { signal });
    await client.getGenerationById('gen/1', { signal });
    await client.listGenerations({ projectId: 'project one' }, { signal });
    await client.listProjects({ signal });
    await client.listProjectSummaries({ signal });
    await client.getProject('project/one', { signal });
    await client.listSessions('project/one', { signal });
    await client.getSession('session/one', { signal });
    await client.getProjectHistory('project/one', {}, { signal });
    await client.listFavorites({}, { signal });
    await client.listModelPreferences({ signal });
    await client.listProviderConfigurations({ signal });

    expect(fetcher).toHaveBeenCalledTimes(15);
    for (const [index, [, init]] of fetcher.mock.calls.entries()) {
      if (index === 3 || index === 4) {
        expect(init).toEqual({ signal: expect.any(AbortSignal) });
      } else {
        expect(init).toEqual({ signal });
      }
    }
  });
});
