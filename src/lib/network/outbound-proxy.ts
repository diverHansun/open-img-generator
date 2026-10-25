import { execFileSync } from 'node:child_process';
import { BlockList, isIP } from 'node:net';
import { Agent, Pool, ProxyAgent, setGlobalDispatcher } from 'undici';

import { logSafeEvent } from '../observability/safe-logger';

/**
 * Outbound proxy for provider and media requests. Node's global fetch ignores
 * HTTP(S)_PROXY by default, so overseas providers (OpenAI, xAI, ZenMux, …)
 * time out on machines that reach them only through a local proxy. This
 * module mirrors the machine's own network setup at server start:
 *
 *   1. OUTBOUND_PROXY: `off`/`direct` disables, a URL forces that proxy;
 *   2. HTTPS_PROXY / HTTP_PROXY / NO_PROXY from the process environment;
 *   3. the OS system proxy (macOS `scutil --proxy`, Windows Internet Settings).
 */

export type ProxySettings = {
  httpProxy?: string;
  httpsProxy?: string;
  noProxy: string[];
};

type Env = Record<string, string | undefined>;

export type ResolvedProxy =
  | { source: 'override' | 'env' | 'system'; settings: ProxySettings }
  | { source: 'disabled' | 'none'; settings?: undefined };

const LOOPBACK_NO_PROXY = ['localhost', '127.0.0.1', '[::1]', '127.0.0.0/8'];

function envValue(env: Env, name: string): string | undefined {
  const value = env[name.toLowerCase()] || env[name];
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function splitList(value: string | undefined, separator: RegExp): string[] {
  return (value ?? '')
    .split(separator)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** Preserve OS bypass rules instead of silently sending local traffic to a proxy. */
export function normalizeNoProxyEntries(entries: string[]): string[] {
  return [...new Set([...LOOPBACK_NO_PROXY, ...entries.map((entry) => entry.trim()).filter(Boolean)])];
}

export function shouldBypassProxy(url: URL, entries: string[]): boolean {
  const hostname = url.hostname.toLowerCase();
  const address = hostname.replace(/^\[|\]$/g, '');
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  return entries.some((rawEntry) => {
    const entry = rawEntry.toLowerCase();
    if (entry === '*') return true;
    if (entry === '<local>') return !address.includes('.') && !address.includes(':');
    if (entry.includes('/')) {
      const [network, prefix] = entry.split('/');
      const version = isIP(network!);
      if (!version || version !== isIP(address) || !/^\d+$/.test(prefix ?? '')) return false;
      try {
        const block = new BlockList();
        const family = version === 6 ? 'ipv6' : 'ipv4';
        block.addSubnet(network!, Number(prefix), family);
        return block.check(address, family);
      } catch {
        return false;
      }
    }
    const match = entry.match(/^(\[[^\]]+\]|[^:]+):(\d+)$/);
    if (match && match[2] !== port) return false;
    const host = match ? match[1]! : entry;
    if (host === hostname || host === address) return true;
    if (host.startsWith('.')) return hostname.endsWith(host);
    if (host.includes('*')) {
      const pattern = host.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
      return new RegExp(`^${pattern}$`).test(hostname);
    }
    return false;
  });
}

function withScheme(hostPort: string): string {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(hostPort) ? hostPort : `http://${hostPort}`;
}

/** Parses `scutil --proxy` output (macOS system proxy). */
export function parseScutilProxy(output: string): ProxySettings | undefined {
  const field = (name: string) =>
    output.match(new RegExp(`^\\s*${name}\\s*:\\s*(\\S+)\\s*$`, 'm'))?.[1];
  const proxyFor = (prefix: 'HTTP' | 'HTTPS') => {
    const host = field(`${prefix}Proxy`);
    const port = field(`${prefix}Port`);
    return field(`${prefix}Enable`) === '1' && host && port
      ? `http://${host}:${port}`
      : undefined;
  };
  const httpProxy = proxyFor('HTTP');
  const httpsProxy = proxyFor('HTTPS');
  if (!httpProxy && !httpsProxy) return undefined;

  const exceptions = output.match(/ExceptionsList\s*:\s*<array>\s*\{([^}]*)\}/)?.[1] ?? '';
  const noProxy = [...exceptions.matchAll(/^\s*\d+\s*:\s*(\S+)\s*$/gm)].map((m) => m[1]!);
  if (field('ExcludeSimpleHostnames') === '1') noProxy.push('<local>');
  return { httpProxy, httpsProxy, noProxy: normalizeNoProxyEntries(noProxy) };
}

/** Parses `reg query` output for HKCU Internet Settings (Windows system proxy). */
export function parseWindowsInternetSettings(output: string): ProxySettings | undefined {
  const value = (name: string) =>
    output.match(new RegExp(`^\\s*${name}\\s+REG_\\w+\\s+(.*?)\\s*$`, 'mi'))?.[1];
  if (Number(value('ProxyEnable')) !== 1) return undefined;
  const server = value('ProxyServer');
  if (!server) return undefined;

  let httpProxy: string | undefined;
  let httpsProxy: string | undefined;
  if (server.includes('=')) {
    for (const part of splitList(server, /;/)) {
      const [scheme, address] = part.split('=', 2);
      if (!address) continue;
      if (scheme?.toLowerCase() === 'http') httpProxy = withScheme(address);
      if (scheme?.toLowerCase() === 'https') httpsProxy = withScheme(address);
    }
  } else {
    httpProxy = httpsProxy = withScheme(server);
  }
  if (!httpProxy && !httpsProxy) return undefined;
  return {
    httpProxy,
    httpsProxy,
    noProxy: normalizeNoProxyEntries(splitList(value('ProxyOverride'), /;/)),
  };
}

export function readSystemProxy(platform: NodeJS.Platform = process.platform): ProxySettings | undefined {
  try {
    if (platform === 'darwin') {
      return parseScutilProxy(
        execFileSync('/usr/sbin/scutil', ['--proxy'], { encoding: 'utf8', timeout: 2_000 }),
      );
    }
    if (platform === 'win32') {
      return parseWindowsInternetSettings(
        execFileSync(
          'reg',
          ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
          { encoding: 'utf8', timeout: 2_000, windowsHide: true },
        ),
      );
    }
  } catch {
    // No readable system proxy: fall through to direct connections.
  }
  return undefined;
}

export function resolveOutboundProxy(
  env: Env,
  readSystem: () => ProxySettings | undefined = readSystemProxy,
): ResolvedProxy {
  const noProxy = normalizeNoProxyEntries(splitList(envValue(env, 'NO_PROXY'), /,/));
  const override = env.OUTBOUND_PROXY?.trim();
  if (override) {
    if (/^(off|direct|none|false|0)$/i.test(override)) return { source: 'disabled' };
    const proxy = withScheme(override);
    return { source: 'override', settings: { httpProxy: proxy, httpsProxy: proxy, noProxy } };
  }

  const httpsProxy = envValue(env, 'HTTPS_PROXY');
  const httpProxy = envValue(env, 'HTTP_PROXY');
  if (httpsProxy || httpProxy) {
    return {
      source: 'env',
      settings: { httpProxy: httpProxy ?? httpsProxy, httpsProxy: httpsProxy ?? httpProxy, noProxy },
    };
  }

  const system = readSystem();
  return system
    ? { source: 'system', settings: { ...system, noProxy: normalizeNoProxyEntries([...system.noProxy, ...noProxy]) } }
    : { source: 'none' };
}

/** Applies one routing policy to provider requests and media downloads on Node 20/22/24. */
export function installOutboundProxy(env: Env = process.env): ResolvedProxy {
  const resolved = resolveOutboundProxy(env);
  const settings = resolved.settings;
  // Validate before constructing an agent; never echo a proxy URL with credentials.
  for (const proxy of [settings?.httpProxy, settings?.httpsProxy]) {
    if (!proxy) continue;
    try {
      const url = new URL(proxy);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
    } catch {
      throw new Error('Invalid outbound proxy: use an HTTP(S) proxy URL');
    }
  }
  setGlobalDispatcher(new Agent({
    factory(origin, options) {
      const url = new URL(origin);
      const proxy = url.protocol === 'https:' ? settings?.httpsProxy : settings?.httpProxy;
      return proxy && !shouldBypassProxy(url, settings!.noProxy)
        ? new ProxyAgent(proxy)
        : new Pool(origin, options);
    },
  }));
  const proxy = settings?.httpsProxy ?? settings?.httpProxy;
  const proxyUrl = proxy ? new URL(proxy) : undefined;
  logSafeEvent({
    event: 'network.proxy_configured',
    source: resolved.source,
    ...(proxyUrl ? { hostname: proxyUrl.hostname, port: Number(proxyUrl.port) || (proxyUrl.protocol === 'https:' ? 443 : 80) } : {}),
  });
  return resolved;
}
