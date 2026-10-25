import { describe, expect, it } from 'vitest';

import {
  buildGeminiImageRequestBody,
  parseGeminiImages,
  readGeminiBlockReason,
} from './gemini-content';

describe('buildGeminiImageRequestBody', () => {
  it('builds a text-to-image generateContent body', () => {
    expect(
      buildGeminiImageRequestBody({ prompt: 'a fox', aspectRatio: '16:9', imageSize: '2K' }),
    ).toEqual({
      contents: [{ role: 'user', parts: [{ text: 'a fox' }] }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: { aspectRatio: '16:9', imageSize: '2K' },
      },
    });
  });
});

describe('parseGeminiImages', () => {
  it('collects inline images across candidates and parts', () => {
    const images = parseGeminiImages({
      candidates: [
        {
          content: {
            parts: [
              { text: 'Here you go' },
              { inlineData: { mimeType: 'image/png', data: 'AAA=' } },
              { inline_data: { mime_type: 'image/jpeg', data: 'BBB=' } },
            ],
          },
        },
      ],
    });
    expect(images.map((image) => [image.url, image.index])).toEqual([
      ['data:image/png;base64,AAA=', 0],
      ['data:image/jpeg;base64,BBB=', 1],
    ]);
  });

  it('skips interim thought images', () => {
    const images = parseGeminiImages({
      candidates: [
        {
          content: {
            parts: [
              { thought: true, inlineData: { mimeType: 'image/png', data: 'DRAFT=' } },
              { inlineData: { mimeType: 'image/png', data: 'FINAL=' } },
            ],
          },
        },
      ],
    });
    expect(images).toHaveLength(1);
    expect(images[0]?.url).toBe('data:image/png;base64,FINAL=');
  });

  it('falls back to image/png for non-image MIME types', () => {
    const [image] = parseGeminiImages({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'text/plain', data: 'A=' } }] } }],
    });
    expect(image?.contentType).toBe('image/png');
  });

  it('returns nothing for malformed payloads', () => {
    expect(parseGeminiImages(undefined)).toEqual([]);
    expect(parseGeminiImages({ candidates: [null, { content: { parts: 'x' } }] })).toEqual([]);
  });
});

describe('readGeminiBlockReason', () => {
  it('reads prompt feedback block reasons', () => {
    expect(readGeminiBlockReason({ promptFeedback: { blockReason: 'SAFETY' } })).toBe('SAFETY');
  });

  it('reads safety finish reasons', () => {
    expect(
      readGeminiBlockReason({ candidates: [{ finishReason: 'IMAGE_SAFETY' }] }),
    ).toBe('IMAGE_SAFETY');
  });

  it('ignores normal completions', () => {
    expect(readGeminiBlockReason({ candidates: [{ finishReason: 'STOP' }] })).toBeUndefined();
  });
});
