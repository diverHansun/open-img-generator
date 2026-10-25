/** Next.js server start hook; runs once per server process before requests. */
export async function register(): Promise<void> {
  // Keep the import inside this literal check so the Edge bundle drops it.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { installOutboundProxy } = await import('./lib/network/outbound-proxy');
    installOutboundProxy();
  }
}
