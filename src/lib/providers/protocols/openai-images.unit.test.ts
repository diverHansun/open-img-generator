import { describe, expect, it } from 'vitest';

import {
  parseOpenAiImagesResponse,
  readOpenAiErrorEnvelope,
} from './openai-images';

describe('parseOpenAiImagesResponse', () => {
  it('keeps remote URLs and revised prompts', () => {
    const images = parseOpenAiImagesResponse({
      data: [{ url: 'https://cdn.example.com/a.png', revised_prompt: 'A cat' }],
    });
    expect(images).toEqual([
      {
        source: 'remote',
        url: 'https://cdn.example.com/a.png',
        width: null,
        height: null,
        contentType: 'image/png',
        index: 0,
        revisedPrompt: 'A cat',
      },
    ]);
  });

  it('turns Base64 into data URLs using output_format', () => {
    const [image] = parseOpenAiImagesResponse({
      output_format: 'jpeg',
      data: [{ b64_json: 'aGVsbG8=' }],
    });
    expect(image?.source).toBe('inline');
    expect(image?.url).toBe('data:image/jpeg;base64,aGVsbG8=');
    expect(image?.contentType).toBe('image/jpeg');
  });

  it.each([
    ['content_type', 'image/webp'],
    ['mime_type', 'image/jpeg'],
    ['media_type', 'image/png'],
  ])('prefers the per-item %s field', (field, contentType) => {
    const [image] = parseOpenAiImagesResponse({
      output_format: 'webp',
      data: [{ b64_json: 'aGk=', [field]: contentType }],
    });
    expect(image?.contentType).toBe(contentType);
    expect(image?.url).toBe(`data:${contentType};base64,aGk=`);
  });

  it('ignores non-image per-item MIME types', () => {
    const [image] = parseOpenAiImagesResponse({
      data: [{ b64_json: 'aGk=', media_type: 'text/html' }],
    });
    expect(image?.contentType).toBe('image/png');
  });

  it('returns no images for malformed payloads', () => {
    expect(parseOpenAiImagesResponse(null)).toEqual([]);
    expect(parseOpenAiImagesResponse({ data: 'nope' })).toEqual([]);
    expect(parseOpenAiImagesResponse([])).toEqual([]);
  });
});

describe('readOpenAiErrorEnvelope', () => {
  it('reads nested error objects', () => {
    expect(
      readOpenAiErrorEnvelope({
        error: { message: 'bad', code: 'invalid_api_key', type: 'auth' },
      }),
    ).toEqual({ message: 'bad', code: 'invalid_api_key', type: 'auth' });
  });

  it('accepts a bare string error', () => {
    expect(readOpenAiErrorEnvelope({ error: 'oops' })).toEqual({ message: 'oops' });
  });

  it('tolerates missing envelopes', () => {
    expect(readOpenAiErrorEnvelope('text')).toEqual({});
    expect(readOpenAiErrorEnvelope({})).toEqual({});
  });
});
