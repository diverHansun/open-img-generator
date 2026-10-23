import { describe, expect, it } from 'vitest';

import {
  acceptProviderRemoteImage,
  providerRemoteHostRules,
  RemoteImageUrlError,
} from './remote-url';

describe('remote image URL policy', () => {
  it('accepts a declared Provider media host without resolving or fetching it', () => {
    expect(acceptProviderRemoteImage(
      'qwen',
      'qwen-image-2.0-pro',
      'https://dashscope-7c2c.oss-accelerate.aliyuncs.com/result.png?token=secret',
      Date.parse('2026-10-19T09:20:54.000Z'),
    )).toMatchObject({
      hostname: 'dashscope-7c2c.oss-accelerate.aliyuncs.com',
      // DashScope signs result URLs for 24 hours.
      expiresAt: '2026-10-20T09:20:54.000Z',
    });
  });

  it('exposes declared CDN host rules for remote output models only', () => {
    expect(providerRemoteHostRules('qwen', 'qwen-image-3.0')).toEqual(['.aliyuncs.com']);
    expect(providerRemoteHostRules('doubao', 'unknown-model')).toEqual([]);
  });

  it('accepts ERNIE Image Turbo output from its verified CDN host', () => {
    expect(acceptProviderRemoteImage(
      'siliconflow',
      'baidu/ERNIE-Image-Turbo',
      'https://s3.6scloud.com/ernie/result.png?signature=redacted',
    )).toMatchObject({
      hostname: 's3.6scloud.com',
      expiresAt: null,
    });
  });

  it('does not broaden ERNIE Image Turbo to lookalike CDN hosts', () => {
    expect(() => acceptProviderRemoteImage(
      'siliconflow',
      'baidu/ERNIE-Image-Turbo',
      'https://s3.6scloud.com.attacker.example/ernie/result.png',
    )).toThrow('not declared');
  });

  it.each([
    'http://v3.fal.media/result.png',
    'https://127.0.0.1/result.png',
    'https://localhost/result.png',
    'https://v3.fal.media/result.png#fragment',
    'https://attacker.example/result.png',
  ])('rejects unsafe or undeclared URL %s', (url) => {
    expect(() => acceptProviderRemoteImage(
      'fal',
      'fal-ai/flux/schnell',
      url,
    )).toThrow(RemoteImageUrlError);
  });

  it('does not let a suffix-like attacker hostname match', () => {
    expect(() => acceptProviderRemoteImage(
      'fal',
      'fal-ai/flux/schnell',
      'https://fal.media.attacker.example/result.png',
    )).toThrow('not declared');
  });
});
