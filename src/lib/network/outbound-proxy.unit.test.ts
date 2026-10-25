import { describe, expect, it } from 'vitest';

import {
  normalizeNoProxyEntries,
  parseScutilProxy,
  parseWindowsInternetSettings,
  resolveOutboundProxy,
  shouldBypassProxy,
} from './outbound-proxy';

const SCUTIL_OUTPUT = `<dictionary> {
  ExceptionsList : <array> {
    0 : 127.0.0.1
    1 : 192.168.0.0/16
    2 : localhost
    3 : *.local
    4 : <local>
  }
  FTPPassive : 1
  HTTPEnable : 1
  HTTPPort : 7897
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7897
  HTTPSProxy : 127.0.0.1
  ProxyAutoConfigEnable : 0
}`;

describe('outbound proxy', () => {
  it('reads the macOS system proxy and preserves system bypass rules', () => {
    expect(parseScutilProxy(SCUTIL_OUTPUT)).toEqual({
      httpProxy: 'http://127.0.0.1:7897',
      httpsProxy: 'http://127.0.0.1:7897',
      noProxy: ['localhost', '127.0.0.1', '[::1]', '127.0.0.0/8', '192.168.0.0/16', '*.local', '<local>'],
    });
  });

  it('honors macOS ExcludeSimpleHostnames even without an ExceptionsList entry', () => {
    const settings = parseScutilProxy(`
      HTTPEnable : 1
      HTTPProxy : 127.0.0.1
      HTTPPort : 7897
      ExcludeSimpleHostnames : 1
    `);
    expect(shouldBypassProxy(new URL('http://gateway:8080'), settings!.noProxy)).toBe(true);
    expect(shouldBypassProxy(new URL('http://gateway.example:8080'), settings!.noProxy)).toBe(false);
  });

  it('treats a disabled macOS system proxy as none', () => {
    expect(
      parseScutilProxy(SCUTIL_OUTPUT.replace(/HTTPS?Enable : 1/g, (m) => m.replace('1', '0'))),
    ).toBeUndefined();
  });

  it('reads both Windows ProxyServer formats', () => {
    const settings = (server: string) => `
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    ${server}
    ProxyOverride    REG_SZ    localhost;127.*;<local>`;
    expect(parseWindowsInternetSettings(settings('127.0.0.1:7890'))).toEqual({
      httpProxy: 'http://127.0.0.1:7890',
      httpsProxy: 'http://127.0.0.1:7890',
      noProxy: ['localhost', '127.0.0.1', '[::1]', '127.0.0.0/8', '127.*', '<local>'],
    });
    expect(
      parseWindowsInternetSettings(settings('http=10.0.0.2:8080;socks=10.0.0.2:1080')),
    ).toMatchObject({ httpProxy: 'http://10.0.0.2:8080', httpsProxy: undefined });
    expect(
      parseWindowsInternetSettings(settings('127.0.0.1:7890').replace('0x1', '0x0')),
    ).toBeUndefined();
  });

  it('prefers OUTBOUND_PROXY, then env proxies, then the system proxy', () => {
    const system = () => ({ httpsProxy: 'http://sys:1', httpProxy: 'http://sys:1', noProxy: [] });
    expect(resolveOutboundProxy({ OUTBOUND_PROXY: 'off', HTTPS_PROXY: 'http://env:2' }, system))
      .toEqual({ source: 'disabled' });
    expect(resolveOutboundProxy({ OUTBOUND_PROXY: '127.0.0.1:3' }, system).settings?.httpsProxy)
      .toBe('http://127.0.0.1:3');
    expect(resolveOutboundProxy({ https_proxy: 'http://env:2', NO_PROXY: 'corp.lan' }, system))
      .toEqual({
        source: 'env',
        settings: {
          httpProxy: 'http://env:2',
          httpsProxy: 'http://env:2',
          noProxy: ['localhost', '127.0.0.1', '[::1]', '127.0.0.0/8', 'corp.lan'],
        },
      });
    expect(resolveOutboundProxy({}, system).source).toBe('system');
    expect(resolveOutboundProxy({}, () => undefined)).toEqual({ source: 'none' });
  });

  it('always bypasses loopback so the app never proxies its own origin', () => {
    expect(normalizeNoProxyEntries([])).toEqual(['localhost', '127.0.0.1', '[::1]', '127.0.0.0/8']);
  });
  it('merges environment bypass rules with the system proxy', () => {
    const resolved = resolveOutboundProxy({ NO_PROXY: 'internal.example' }, () => ({
      httpProxy: 'http://sys:80', noProxy: ['*.local'],
    }));
    expect(resolved.settings?.noProxy).toContain('internal.example');
    expect(resolved.settings?.noProxy).toContain('*.local');
  });

  it('uses lowercase proxy variables consistently with Node and common CLI tools', () => {
    expect(resolveOutboundProxy({ HTTPS_PROXY: 'http://upper:80', https_proxy: 'http://lower:80' })
      .settings?.httpsProxy).toBe('http://lower:80');
  });

  it.each([
    ['http://127.0.0.2', [], true],
    ['http://[::1]:3000', [], true],
    ['http://192.168.2.3', ['192.168.0.0/16'], true],
    ['http://192.169.2.3', ['192.168.0.0/16'], false],
    ['http://printer', ['<local>'], true],
    ['http://printer.example', ['<local>'], false],
    ['https://sub.example.com', ['*.example.com'], true],
    ['https://notexample.com', ['*.example.com'], false],
    ['http://10.1.2.3', ['10.*'], true],
    ['https://example.com:8443', ['example.com:8443'], true],
    ['https://example.com', ['example.com:8443'], false],
    ['https://anything.example', ['*'], true],
  ])('bypass policy for %s with %j is %s', (url, entries, expected) => {
    expect(shouldBypassProxy(new URL(url), normalizeNoProxyEntries(entries))).toBe(expected);
  });

});
