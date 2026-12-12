import { expect, it, vi } from 'vitest';
import { createTestDb } from '../../../../tests/helpers/db';
import { inspectDatabaseCompatibility } from '../compatibility';
import { FieldValidationError } from '../../errors';
import { deleteUnusedUpload, expireUpload, listUnusedUploads } from './uploads';
import { insertGenerationInput, listStoredGenerationInputs } from './generation-inputs';

function setup() {
  const test = createTestDb();
  test.sqlite.exec(`
    INSERT INTO generations(id,session_id,prompt,status,created_at,updated_at)
      VALUES ('g','default-session','test','completed','2000','2000');
    INSERT INTO generation_jobs(id,generation_id,provider,model,status,created_at,updated_at)
      VALUES ('j','g','fal','model','completed','now','now');
    INSERT INTO images(id,generation_job_id,"index",storage_path,content_type,created_at)
      VALUES ('i','j',0,'i.png','image/png','now');
    INSERT INTO uploads(id,project_id,storage_path,content_type,width,height,size_bytes,created_at)
      VALUES ('u','default-project','u.png','image/png',2,1,8,'2000');
  `);
  return test;
}

it('does not query stored inputs when there are no generation IDs', () => {
  const { db, sqlite } = createTestDb();
  try {
    const query = vi.spyOn(db, 'all');
    expect(listStoredGenerationInputs([], db)).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  } finally { sqlite.close(); }
});

it('enforces input role, source, numbering and upload invariants while allowing deletion tombstones', () => {
  const { db, sqlite } = setup();
  try {
    expect(inspectDatabaseCompatibility(db).ready).toBe(true);
    const insert = sqlite.prepare("INSERT INTO generation_inputs VALUES ('g',?,?,?,?,?)");
    for (const values of [[1,'bad','uploaded',null,'u'], [1,'main','bad',null,null],
      [1,'main','uploaded','i',null], [1,'reference','generated',null,'u']]) {
      expect(() => insert.run(...values)).toThrow(/CHECK/);
    }
    insert.run(1,'main','uploaded',null,'u');
    expect(() => insert.run(1,'reference','generated','i',null)).toThrow(/UNIQUE/);
    insert.run(2,'reference','generated','i',null);
    for (const setter of ["width=NULL", "height=NULL", "storage_path=NULL",
      "removed_at='now', removal_reason='bad', storage_path=NULL",
      "removed_at='now', removal_reason=NULL, storage_path=NULL"]) {
      expect(() => sqlite.exec(`UPDATE uploads SET ${setter}`)).toThrow(/constraint/i);
    }
    sqlite.exec('DELETE FROM images; DELETE FROM uploads');
    expect(sqlite.prepare('SELECT number,role,image_id,upload_id FROM generation_inputs ORDER BY number').all()).toEqual([
      { number: 1, role: 'main', image_id: null, upload_id: null },
      { number: 2, role: 'reference', image_id: null, upload_id: null },
    ]);
    sqlite.exec('DELETE FROM generations');
    expect(sqlite.prepare('SELECT * FROM generation_inputs').all()).toEqual([]);
  } finally { sqlite.close(); }
});

it('rechecks availability and references at write time in both cleanup/admission orders', () => {
  const input = { generationId: 'g', number: 1, role: 'main', source: 'uploaded', id: 'u' } as const;
  for (const cleanupFirst of [true, false]) {
    const { db, sqlite } = setup();
    try {
      expect(listUnusedUploads('2020', db)).toHaveLength(1);
      if (cleanupFirst) {
        expect(deleteUnusedUpload('u', db)).toBe(true);
        expect(() => insertGenerationInput(input, db)).toThrow(FieldValidationError);
        expect(sqlite.prepare('SELECT * FROM generation_inputs').all()).toEqual([]);
      } else {
        insertGenerationInput(input, db);
        expect(deleteUnusedUpload('u', db)).toBe(false);
        sqlite.exec("UPDATE generations SET status='running'");
        expect(expireUpload('u', '2020', '2025', db)).toBe(false);
        sqlite.exec("UPDATE generations SET status='completed'");
        expect(expireUpload('u', '2020', '2025', db)).toBe(true);
        expect(() => insertGenerationInput({ ...input, number: 2 }, db)).toThrow(FieldValidationError);
      }
    } finally { sqlite.close(); }
  }
});
