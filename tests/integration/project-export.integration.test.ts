import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { afterEach, expect, it, vi } from 'vitest';

import { createGenerationAndJob, generationInputs, insertGenerationAnnotations, uploads } from '../../src/lib/db';
import { createImage } from '../../src/lib/db/queries/images';
import { createProjectExportArchive, type ProjectExportManifest } from '../../src/lib/project-export';
import { verifyStorageOwnership } from '../../src/lib/storage/ownership';
import { makeAnnotationSet } from '../factories';
import { createTestDb } from '../helpers/db';

afterEach(() => vi.unstubAllEnvs());

it('EXP-1 exports shared inputs once, reuses packaged outputs and preserves input tombstones', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'export-inputs-'));
  const storage = path.join(tmp, 'media');
  vi.stubEnv('LOCAL_STORAGE_DIR', storage);
  const { db, sqlite } = createTestDb();
  try {
    verifyStorageOwnership(storage, db);
    const createdAt = '2026-07-22T10:00:00.000Z';
    const projectId = 'default-project';
    sqlite.prepare('INSERT INTO projects VALUES (?, ?, ?, ?)').run('other-project', 'Other', createdAt, createdAt);
    sqlite.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?)').run('moving-session', projectId, 'Moving', createdAt, createdAt);
    for (const id of ['a-edit', 'b-edit', 'c-source', 'd-pending', 'e-moving']) {
      const status = id === 'd-pending' ? 'pending' : 'completed';
      createGenerationAndJob(
        { id, sessionId: id === 'e-moving' ? 'moving-session' : 'default-session', prompt: id, createdAt, updatedAt: createdAt, status },
        { id: 'job-' + id, generationId: id, provider: 'doubao', model: 'doubao-seedream-4-0-250828',
          sentPrompt: id.startsWith('a-') ? 'role note\n\na-edit' : undefined, createdAt, updatedAt: createdAt, status }, db,
      );
    }
    for (const [id, jobId] of [['shared', 'job-c-source'], ['outside', 'job-d-pending'], ['moved', 'job-e-moving']] as const) {
      const storagePath = id + '.png';
      fs.writeFileSync(path.join(storage, storagePath), id);
      createImage({ id, jobId, index: 0, storagePath, contentType: 'image/png',
        width: 8, height: 6, sizeBytes: id.length, createdAt }, db);
    }
    for (const id of ['shared', 'missing', 'expired', 'deleted']) {
      const expired = id === 'expired';
      db.insert(uploads).values({ id, projectId, storagePath: expired ? null : id + '.jpg',
        contentType: 'image/jpeg', width: 4, height: 2, sizeBytes: 6, createdAt,
        removedAt: expired ? createdAt : null, removalReason: expired ? 'retention_expired' : null }).run();
    }
    fs.writeFileSync(path.join(storage, 'shared.jpg'), 'upload');
    for (const generationId of ['a-edit', 'b-edit']) {
      db.insert(generationInputs).values([
        { generationId, number: 7, role: 'reference', source: 'generated', imageId: 'moved' },
        { generationId, number: 6, role: 'reference', source: 'uploaded', uploadId: 'deleted' },
        { generationId, number: 5, role: 'reference', source: 'uploaded', uploadId: 'expired' },
        { generationId, number: 4, role: 'reference', source: 'uploaded', uploadId: 'missing' },
        { generationId, number: 3, role: 'reference', source: 'generated', imageId: 'outside' },
        { generationId, number: 2, role: 'reference', source: 'generated', imageId: 'shared' },
        { generationId, number: 1, role: 'main', source: 'uploaded', uploadId: 'shared' },
      ]).run();
    }
    sqlite.prepare('DELETE FROM uploads WHERE id = ?').run('deleted');

    sqlite.prepare('UPDATE sessions SET project_id = ? WHERE id = ?').run('other-project', 'moving-session');
    const annotations = makeAnnotationSet();
    insertGenerationAnnotations('a-edit', annotations, createdAt, db);
    const archive = createProjectExportArchive(projectId, db);
    const zip = path.join(tmp, archive.filename);
    await pipeline(archive.stream, fs.createWriteStream(zip));
    const windows = process.platform === 'win32';
    const entries = execFileSync(windows ? 'tar.exe' : 'unzip', windows ? ['-tf', zip] : ['-Z1', zip], { encoding: 'utf8' }).trim().split(/\r?\n/);
    execFileSync(windows ? 'tar.exe' : 'unzip', windows ? ['-xf', zip, '-C', tmp] : ['-q', zip, '-d', tmp]);
    const root = archive.filename.slice(0, -4);
    const manifest: ProjectExportManifest = JSON.parse(fs.readFileSync(path.join(tmp, root, 'history.json'), 'utf8'));
    const generations = manifest.sessions.flatMap(s => s.generations);
    expect(generations.map(g => g.id)).toEqual(['a-edit', 'b-edit', 'c-source']);
    const [first, second, source] = generations;
    expect(first!.annotations).toEqual(annotations);
    expect(second).not.toHaveProperty('annotations');
    expect(source).not.toHaveProperty('annotations');
    expect(first!.jobs[0]?.sentPrompt).toBe('role note\n\na-edit');
    expect(second!.jobs[0]?.sentPrompt).toBeNull();
    expect(source!.inputs).toEqual([]);
    expect(source!.jobs[0]?.model).toBe('doubao-seedream-4-0-250828');
    const packagedOutput = source!.images[0]!.file;
    expect(first!.inputs).toEqual(second!.inputs);
    expect(first!.inputs).toMatchObject([
      { number: 1, role: 'main', source: 'uploaded', id: 'shared', width: 4, height: 2, removed: false, availability: 'exported', file: root + '/inputs/uploaded-shared.jpg' },
      { number: 2, source: 'generated', id: 'shared', removed: false, availability: 'exported', file: packagedOutput },
      { number: 3, id: 'outside', file: root + '/inputs/generated-outside.png' },
      { number: 4, id: 'missing', width: 4, height: 2, removed: false, availability: 'unavailable', file: null },
      { number: 5, id: 'expired', width: 4, height: 2, removed: true, availability: 'unavailable', file: null },
      { number: 6, id: null, width: null, height: null, removed: true, availability: 'unavailable', file: null },
      { number: 7, id: 'moved', removed: false, availability: 'unavailable', file: null },
    ]);
    expect(entries.filter(entry => !entry.endsWith('/'))).toHaveLength(4); // Three images and history.json.
    const contents = first!.inputs.flatMap(input => input.file ? [fs.readFileSync(path.join(tmp, input.file), 'utf8')] : []);
    expect(contents).toEqual(['upload', 'shared', 'outside']);
  } finally {
    sqlite.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
