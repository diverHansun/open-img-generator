import { describe, expect, it } from 'vitest';
import { makeAnnotationSet } from '../../../tests/factories';
import { FieldValidationError } from '../errors';
import { ANNOTATION_LIMITS as limits } from './contract';
import { assertAnnotationJsonSize, assertAnnotationFormatVersion, validateAnnotations } from './validate';

const set = (...items: unknown[]) => ({ version: 1, items });
const [point, box, brush] = makeAnnotationSet().items;
function rejects(value: unknown, field: string, annotationNumber?: number) {
  expect(() => validateAnnotations(value)).toThrowError(expect.objectContaining({
    name: FieldValidationError.name,
    details: { field, reason: expect.any(String), ...(annotationNumber && { annotationNumber }) },
  }));
}

describe('annotation validation', () => {
  it('VAL-1 preserves order and normalizes coordinates, widths and comment lines', () => {
    const input = set({ ...point, x: 0.123456, comment: '  红\r\n杯🥤  ' },
      { ...box, width: 0.33339 }, { ...brush, strokeWidth: 0.01009, strokes: [{ points: [-0, 0.12345] }] });
    expect(validateAnnotations(input)).toEqual(set({ ...point, x: 0.1235, comment: '红 杯🥤' },
      { ...box, width: 0.3334 }, { ...brush, strokeWidth: 0.0101, strokes: [{ points: [0, 0.1235] }] }));
    expect(input.items[0]).toMatchObject({ x: 0.123456 });
    expect(validateAnnotations(set({ ...point, x: 0.00015, y: 0.0001499999999999 }))?.items[0])
      .toMatchObject({ x: 0.0002, y: 0.0001 });
  });

  it('VAL-2 accepts omission and a versioned empty collection', () => {
    expect(validateAnnotations(undefined)).toBeUndefined();
    expect(validateAnnotations(set())).toBeUndefined();
    for (const bad of [null, [], {}, { version: 1, items: null }]) expect(() => validateAnnotations(bad)).toThrow(FieldValidationError);
  });

  it('VAL-3 validates both the raw range and the four-decimal grid', () => {
    for (const x of [NaN, Infinity, -0.00001, 1.00001, '0.5', null]) rejects(set(point, { ...point, x }), 'x', 2);
    for (const geometry of [{ x: 0.9, width: 0.11 }, { x: 0.99995, width: 0.00005 },
      { x: 0.99996, width: 0.000041 }, { width: 0 }, { width: 0.00001 }]) {
      rejects(set({ ...box, ...geometry }), 'width', 1);
    }
    for (const height of [0, 0.00001, 0.49]) rejects(set({ ...box, height }), 'height', 1);
    for (const strokeWidth of [0, 0.00001, 0.10001, 0.11]) rejects(set({ ...brush, strokeWidth }), 'strokeWidth', 1);
    rejects(set({ ...brush, strokes: [{ points: [0, 1] }, { points: [0.1, Infinity] }] }), 'strokes[1].points[1]', 1);
    expect(validateAnnotations(set({ ...box, x: 0.9, width: 0.1 }))).toBeDefined();
  });

  it('VAL-4 requires comments for point and box and omits empty brush comments', () => {
    for (const base of [point, box]) {
      for (const comment of [undefined, null, ' \n ']) rejects(set(point, { ...base, comment }), 'comment', 2);
    }
    for (const comment of [undefined, ' \n ']) expect(validateAnnotations(set({ ...brush, comment }))).toEqual(set(brush));
    rejects(set({ ...brush, comment: 1 }), 'comment', 1);
  });

  it('VAL-8 keeps known brush colours, rejects anything else and leaves colourless brushes as they were', () => {
    for (const color of ['red', 'orange', 'blue', 'green', 'black', 'white'] as const) {
      expect(validateAnnotations(set({ ...brush, color }))).toEqual(set({ ...brush, color }));
    }
    expect(validateAnnotations(set(brush))?.items[0]).not.toHaveProperty('color');
    expect(validateAnnotations(set({ ...brush, color: '#eC489a' }))?.items[0]).toMatchObject({ color: '#EC489A' });
    for (const color of ['purple', '#fff', '#112233ff', 'abcdef', '#0gg000', '#123456 ', '#123456\n', 'Red', '', '__proto__', 'toString', null, 1, ['red']]) {
      rejects(set(point, { ...brush, color }), 'color', 2);
    }
    rejects(set({ ...point, color: 'red' }), 'items.color', 1);
  });

  it('VAL-5 rejects oversized lists before reading an element or copying earlier coordinate arrays', () => {
    function unreadable(length: number): unknown[] {
      const array = new Array(length);
      Object.defineProperty(array, 0, { get() { throw Error('traversed too early'); } });
      return array;
    }
    rejects({ version: 1, items: unreadable(21) }, 'items');
    rejects(set({ ...brush, strokes: unreadable(51) }), 'strokes', 1);
    rejects(set({ ...brush, strokes: [{ points: unreadable(20_000) }] }, brush), 'points');
    const first = { ...brush, strokes: [{ points: unreadable(2) }] };
    rejects(set(first, { ...point, comment: '字'.repeat(501) }), 'comment', 2);
    rejects(set(first, ...Array(8).fill({ ...point, comment: '🥤'.repeat(250) }), { ...point, comment: '字' }), 'comment');
  });

  it('VAL-5 counts normalized UTF-16 code units including surrogate pairs', () => {
    const text = '🥤'.repeat(249) + '\r\n字';
    const value = validateAnnotations(set({ ...point, comment: ' \r\n' + text + '  ' }));
    expect(value?.items[0].comment?.length).toBe(500);
    rejects(set({ ...point, comment: text + '字' }), 'comment', 1);
  });

  it('VAL-5 measures the serialized normalized set in UTF-8 bytes', () => {
    const cap = 256 * 1024;
    expect(limits.jsonBytes).toBe(cap);
    const prefix = '{"comment":"';
    const suffix = '"}';
    const asciiBytes = Buffer.byteLength(prefix + suffix);
    const emoji = '🥤'.repeat(Math.floor((cap - asciiBytes) / 4));
    const padding = ' '.repeat((cap - asciiBytes) % 4);
    const json = prefix + emoji + padding + suffix;
    expect(Buffer.byteLength(json)).toBe(cap);
    expect(() => assertAnnotationJsonSize(json)).not.toThrow();
    expect(() => assertAnnotationJsonSize(json + ' ')).toThrow(FieldValidationError);
  });

  it('VAL-6 requires numeric format version 1 for payloads and stored row metadata', () => {
    assertAnnotationFormatVersion(1);
    for (const version of [undefined, null, '1', 0, 2]) {
      rejects({ version, items: [] }, 'version');
      expect(() => assertAnnotationFormatVersion(version)).toThrowError(expect.objectContaining({
        details: { field: 'format_version', reason: 'unsupported_version' },
      }));
    }
    rejects({ ...set(point), format_version: 1 }, 'annotations.format_version');
  });

  it('VAL-6 rejects unknown nested fields, unknown kinds, and malformed strokes', () => {
    rejects(set({ ...point, id: 1 }), 'items.id', 1);
    rejects(set({ ...box, strokes: [] }), 'items.strokes', 1);
    rejects(set({ ...brush, x: 1 }), 'items.x', 1);
    rejects(set(point, { ...point, kind: 'circle' }), 'kind', 2);
    rejects(set({ ...brush, strokes: [] }), 'strokes', 1);
    rejects(set({ ...brush, strokes: [{ points: [0, 0], id: 1 }] }), 'strokes[0].id', 1);
    for (const points of [[], [1], [0, 0, 0], '0,0']) {
      rejects(set({ ...brush, strokes: [{ points }] }), 'strokes[0].points', 1);
    }
  });
});
