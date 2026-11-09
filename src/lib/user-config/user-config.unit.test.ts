import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  clearCredentialCache,
  getCredentialsFilePath,
  hasCredential,
  readEncryptedCredentials,
  readCredentials,
  resetSessionCredentials,
  resolveCredential,
  writeCredentials,
} from './index';

describe('encrypted user credentials', () => {
  const originalEnv = { ...process.env };
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'user-config-test-'));
    process.env.USER_CONFIG_DIR = tempDir;
    process.env.USER_CONFIG_ENCRYPTION_KEY = 'test-master-secret';
    delete process.env.ARK_API_KEY;
    delete process.env.FAL_KEY;
    delete process.env.USER_CONFIG_STORAGE_MODE;
    resetSessionCredentials();
    clearCredentialCache();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    clearCredentialCache();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('round-trips credentials in an encrypted, owner-only file', () => {
    writeCredentials({ ARK_API_KEY: 'ark-secret', FAL_KEY: 'fal-secret' });

    const filePath = getCredentialsFilePath();
    const raw = fs.readFileSync(filePath, 'utf8');
    expect(raw).not.toContain('ark-secret');
    expect(raw).not.toContain('fal-secret');
    expect(readEncryptedCredentials()).toEqual({
      ARK_API_KEY: 'ark-secret',
      FAL_KEY: 'fal-secret',
    });
    if (process.platform !== 'win32') {
      expect(fs.statSync(tempDir).mode & 0o777).toBe(0o700);
      expect(fs.statSync(filePath).mode & 0o777).toBe(0o600);
    }
  });

  it('uses environment credentials first and falls back to the encrypted store', () => {
    writeCredentials({ ARK_API_KEY: 'stored-key' });
    process.env.ARK_API_KEY = 'env-key';
    expect(resolveCredential('ARK_API_KEY')).toBe('env-key');

    delete process.env.ARK_API_KEY;
    clearCredentialCache();
    expect(resolveCredential('ARK_API_KEY')).toBe('stored-key');
    expect(hasCredential('ARK_API_KEY')).toBe(true);
  });

  it('accepts the Google AI Studio environment alias while preserving Gemini precedence', () => {
    delete process.env.GEMINI_API_KEY;
    process.env.GOOGLE_AI_STUDIO_API_KEY = 'studio-key';
    expect(resolveCredential('GEMINI_API_KEY')).toBe('studio-key');
    expect(hasCredential('GEMINI_API_KEY')).toBe(true);
    process.env.GEMINI_API_KEY = 'gemini-key';
    expect(resolveCredential('GEMINI_API_KEY')).toBe('gemini-key');
  });

  it('does not read either Google environment key in the desktop runtime', () => {
    process.env.APP_DESKTOP_RUNTIME = '1';
    process.env.GEMINI_API_KEY = 'shell-gemini';
    process.env.GOOGLE_AI_STUDIO_API_KEY = 'shell-studio';
    writeCredentials({ GEMINI_API_KEY: 'stored-google' });
    expect(resolveCredential('GEMINI_API_KEY')).toBe('stored-google');
  });

  it('ignores retired Kling and Zhipu credentials without rejecting remaining stored keys', () => {
    writeCredentials({
      KLING_API_KEY: 'retired-key',
      ZHIPU_API_KEY: 'retired-zhipu-key',
      FAL_KEY: 'fal-secret',
    } as never);

    expect(readEncryptedCredentials()).toEqual({ FAL_KEY: 'fal-secret' });
  });

  it('does not make a corrupt store prevent env-backed startup', () => {
    fs.mkdirSync(tempDir, { recursive: true });
    fs.writeFileSync(getCredentialsFilePath(), '{not-json');
    clearCredentialCache();
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(resolveCredential('FAL_KEY')).toBeUndefined();
    expect(warning).toHaveBeenCalledOnce();
    process.env.FAL_KEY = 'env-fallback';
    expect(resolveCredential('FAL_KEY')).toBe('env-fallback');
    warning.mockRestore();
  });

  it('requires the encryption key when a user store exists', () => {
    writeCredentials({ ARK_API_KEY: 'stored-key' });
    delete process.env.USER_CONFIG_ENCRYPTION_KEY;
    clearCredentialCache();
    expect(() => readEncryptedCredentials()).toThrow('USER_CONFIG_ENCRYPTION_KEY');
  });

  it('keeps session-memory credentials usable without writing a file', () => {
    process.env.USER_CONFIG_STORAGE_MODE = 'session-memory';
    delete process.env.USER_CONFIG_ENCRYPTION_KEY;

    writeCredentials({ FAL_KEY: 'temporary-key' });

    expect(readCredentials()).toEqual({ FAL_KEY: 'temporary-key' });
    expect(resolveCredential('FAL_KEY')).toBe('temporary-key');
    expect(fs.existsSync(getCredentialsFilePath())).toBe(false);

    resetSessionCredentials();
    expect(resolveCredential('FAL_KEY')).toBeUndefined();
  });

  it('rejects unknown credential names', () => {
    expect(() => writeCredentials({ UNKNOWN_KEY: 'secret' } as never)).toThrow(
      'Unknown provider credential',
    );
  });
});
