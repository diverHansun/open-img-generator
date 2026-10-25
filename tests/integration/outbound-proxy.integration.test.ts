import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fetch, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import { expect, it } from 'vitest';
import { installOutboundProxy } from '../../src/lib/network/outbound-proxy';

// Use the real fetch implementation: other integration suites replace global.fetch.
it('routes fetch through the configured proxy, honors bypasses, and disables an installed proxy', async () => {
  const previous = getGlobalDispatcher();
  const dispatchers = new Set<ReturnType<typeof getGlobalDispatcher>>();
  let tunnels = 0;
  const proxy = http.createServer();
  proxy.on('connect', (_request, socket) => {
    tunnels += 1;
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    socket.once('data', () => socket.end(
      'HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\nproxied',
    ));
  });
  const origin = http.createServer((_request, response) => response.end('direct'));
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  await new Promise<void>((resolve) => origin.listen(0, '127.0.0.1', resolve));
  const proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  const originUrl = `http://127.0.0.1:${(origin.address() as AddressInfo).port}`;
  const install = (env: Record<string, string>) => {
    installOutboundProxy(env);
    dispatchers.add(getGlobalDispatcher());
  };
  try {
    install({ OUTBOUND_PROXY: proxyUrl });
    expect(await (await fetch('http://provider.invalid', { signal: AbortSignal.timeout(3000) })).text())
      .toBe('proxied');
    expect(await (await fetch(originUrl)).text()).toBe('direct');
    expect(tunnels).toBe(1);

    install({ OUTBOUND_PROXY: 'off' });
    await expect(fetch('http://provider.invalid', { signal: AbortSignal.timeout(3000) }))
      .rejects.toThrow();
    expect(tunnels).toBe(1);
  } finally {
    setGlobalDispatcher(previous);
    await Promise.all([...dispatchers].filter((agent) => agent !== previous).map((agent) => agent.close()));
    proxy.closeAllConnections();
    origin.closeAllConnections();
    await Promise.all([proxy, origin].map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  }
});
