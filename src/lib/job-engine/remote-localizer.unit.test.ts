import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDb, type TestDb } from '../../../tests/helpers/db';
import { StorageError } from '../errors';

vi.mock('../storage', async (importOriginal) => ({
  ...await importOriginal<typeof import('../storage')>(),
  downloadAndStore: vi.fn(),
  removeStoredFile: vi.fn(),
}));

import { downloadAndStore, removeStoredFile } from '../storage';
import { localizeRemoteImages } from './remote-localizer';

const NOW = Date.parse('2026-10-19T10:00:00.000Z');
const QWEN_URL = 'https://dashscope-a717.oss-accelerate.aliyuncs.com/result.png?Expires=1';

describe('remote image localizer', () => {
  let testDb: TestDb;

  beforeEach(() => {
    testDb = createTestDb();
    vi.mocked(downloadAndStore).mockReset();
    vi.mocked(removeStoredFile).mockReset();
    // Retry backoff is process-wide; every case starts from a clean schedule.
    delete (globalThis as { __openImageGeneratorRemoteLocalizer?: unknown })
      .__openImageGeneratorRemoteLocalizer;
  });

  afterEach(() => {
    testDb.sqlite.close();
  });

  it('promotes a live remote reference to managed storage with provider CDN rules', async () => {
    seedRemoteImage(testDb, 'image-live', '2026-10-20T09:00:00.000Z');
    vi.mocked(downloadAndStore).mockResolvedValue({
      storagePath: '2026/10/live.png',
      contentType: 'image/png',
      sizeBytes: 2048,
    });

    await expect(localizeRemoteImages({ db: testDb.db, now: NOW })).resolves.toEqual({
      attempted: 1,
      localized: 1,
      failed: 0,
      expired: 0,
    });
    expect(downloadAndStore).toHaveBeenCalledWith(QWEN_URL, {
      proxyMappedHostRules: ['.aliyuncs.com'],
    });
    expect(readImage(testDb, 'image-live')).toEqual({
      source_kind: 'managed',
      storage_path: '2026/10/live.png',
      remote_url: null,
      size_bytes: 2048,
    });
    expect(removeStoredFile).not.toHaveBeenCalled();
  });

  it('skips references whose signed URL has already expired', async () => {
    seedRemoteImage(testDb, 'image-expired', '2026-10-19T09:59:59.000Z');

    await expect(localizeRemoteImages({ db: testDb.db, now: NOW })).resolves.toEqual({
      attempted: 0,
      localized: 0,
      failed: 0,
      expired: 0,
    });
    expect(downloadAndStore).not.toHaveBeenCalled();
  });

  it('backs off after a failed download and retries once the delay passes', async () => {
    seedRemoteImage(testDb, 'image-retry', null);
    vi.mocked(downloadAndStore).mockRejectedValueOnce(
      new StorageError('Remote image URL is not allowed', {
        diagnostic: { category: 'proxy_mapping_not_trusted', hostname: 'cdn.aliyuncs.com' },
      }),
    );

    await expect(localizeRemoteImages({ db: testDb.db, now: NOW }))
      .resolves.toMatchObject({ attempted: 1, failed: 1 });
    await expect(localizeRemoteImages({ db: testDb.db, now: NOW + 1_000 }))
      .resolves.toMatchObject({ attempted: 0 });
    expect(readImage(testDb, 'image-retry').source_kind).toBe('remote');

    vi.mocked(downloadAndStore).mockResolvedValueOnce({
      storagePath: '2026/10/retry.png',
      contentType: 'image/png',
      sizeBytes: 10,
    });
    await expect(localizeRemoteImages({ db: testDb.db, now: NOW + 5_000 }))
      .resolves.toEqual({ attempted: 1, localized: 1, failed: 0, expired: 0 });
    expect(readImage(testDb, 'image-retry').source_kind).toBe('managed');
  });

  it('retires a legacy row without expiry once the provider URL lifetime has passed', async () => {
    seedRemoteImage(testDb, 'image-legacy', null);

    await expect(localizeRemoteImages({
      db: testDb.db,
      now: Date.parse('2026-10-23T03:00:00.000Z'),
    })).resolves.toEqual({ attempted: 0, localized: 0, failed: 0, expired: 1 });
    expect(downloadAndStore).not.toHaveBeenCalled();
    expect(testDb.sqlite
      .prepare('SELECT remote_url, removal_reason FROM images WHERE id = ?')
      .get('image-legacy')).toEqual({ remote_url: null, removal_reason: 'remote_expired' });
  });

  it('stops retrying a permanently rejected URL after three attempts', async () => {
    seedRemoteImage(testDb, 'image-rejected', null);
    vi.mocked(downloadAndStore).mockRejectedValue(
      new StorageError('Remote image download was rejected', {
        diagnostic: { category: 'remote_http_rejected' },
      }),
    );

    let attempts = 0;
    for (let minute = 0; minute < 60; minute += 1) {
      const run = await localizeRemoteImages({ db: testDb.db, now: NOW + minute * 60_000 });
      attempts += run.attempted;
    }
    expect(attempts).toBe(3);
  });

  it('removes downloaded bytes when the row was promoted concurrently', async () => {
    seedRemoteImage(testDb, 'image-race', null);
    vi.mocked(downloadAndStore).mockImplementation(async () => {
      testDb.sqlite
        .prepare(
          `UPDATE images SET source_kind = 'managed', storage_path = '2026/10/first.png',
           remote_url = NULL WHERE id = 'image-race'`,
        )
        .run();
      return { storagePath: '2026/10/second.png', contentType: 'image/png', sizeBytes: 10 };
    });

    await expect(localizeRemoteImages({ db: testDb.db, now: NOW }))
      .resolves.toEqual({ attempted: 1, localized: 0, failed: 0, expired: 0 });
    expect(removeStoredFile).toHaveBeenCalledWith('2026/10/second.png');
    expect(readImage(testDb, 'image-race').storage_path).toBe('2026/10/first.png');
  });

  it('reaches new images beyond a full page of failed downloads', async () => {
    for (let index = 0; index < 101; index += 1) {
      seedRemoteImage(testDb, `image-${String(index).padStart(3, '0')}`, null);
    }
    vi.mocked(downloadAndStore).mockRejectedValue(new StorageError('Unavailable'));
    // All failures are still in backoff at the same clock time.
    for (let run = 0; run < 13; run += 1) {
      await localizeRemoteImages({ db: testDb.db, now: NOW });
    }
    expect(downloadAndStore).toHaveBeenCalledTimes(101);
  });

  it.each(['remote_dns_failed', 'local_write_failed'] as const)(
    'retries %s after three failures when the environment recovers',
    async (category) => {
      seedRemoteImage(testDb, 'image-recover', null);
      vi.mocked(downloadAndStore).mockRejectedValue(new StorageError('Unavailable', {
        diagnostic: { category },
      }));
      for (const delay of [0, 5_000, 15_000]) {
        await localizeRemoteImages({ db: testDb.db, now: NOW + delay });
      }
      vi.mocked(downloadAndStore).mockResolvedValue({
        storagePath: '2026/10/recovered.png', contentType: 'image/png', sizeBytes: 10,
      });
      await expect(localizeRemoteImages({ db: testDb.db, now: NOW + 35_000 }))
        .resolves.toMatchObject({ localized: 1 });
    },
  );
});

function seedRemoteImage(testDb: TestDb, imageId: string, remoteExpiresAt: string | null) {
  const createdAt = '2026-10-19T09:20:54.000Z';
  const generationId = `generation-${imageId}`;
  const jobId = `job-${imageId}`;
  testDb.sqlite
    .prepare(
      `INSERT INTO generations
       (id, session_id, prompt, status, created_at, updated_at)
       VALUES (?, 'default-session', 'Prompt', 'completed', ?, ?)`,
    )
    .run(generationId, createdAt, createdAt);
  testDb.sqlite
    .prepare(
      `INSERT INTO generation_jobs
       (id, generation_id, provider, model, status, provider_handle, error,
        poll_lease_until, created_at, updated_at)
       VALUES (?, ?, 'qwen', 'qwen-image-3.0', 'completed', NULL, NULL, NULL, ?, ?)`,
    )
    .run(jobId, generationId, createdAt, createdAt);
  testDb.sqlite
    .prepare(
      `INSERT INTO images
       (id, generation_job_id, "index", source_kind, storage_path, remote_url,
        remote_expires_at, content_type, width, height, size_bytes, created_at)
       VALUES (?, ?, 0, 'remote', NULL, ?, ?, 'image/png', 1024, 1024, NULL, ?)`,
    )
    .run(imageId, jobId, QWEN_URL, remoteExpiresAt, createdAt);
}

function readImage(testDb: TestDb, imageId: string) {
  return testDb.sqlite
    .prepare(
      'SELECT source_kind, storage_path, remote_url, size_bytes FROM images WHERE id = ?',
    )
    .get(imageId) as {
      source_kind: string;
      storage_path: string | null;
      remote_url: string | null;
      size_bytes: number | null;
    };
}
