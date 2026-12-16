/** @type {import('next').NextConfig} */
const smokeDistDir = process.env.NEXT_SMOKE_DIST_DIR;
const hasSafeSmokeDistDir =
  typeof smokeDistDir === 'string' && /^\.next-smoke-[a-f0-9-]+$/.test(smokeDistDir);
const distDir = hasSafeSmokeDistDir
  ? smokeDistDir
  : process.env.NODE_ENV === 'production'
    ? '.next-build'
    : process.env.DESKTOP_DEV_RUNTIME === '1'
      ? '.next-desktop'
      : undefined;

const nextConfig = {
  output: 'standalone',
  ...(distDir ? { distDir } : {}),
  serverExternalPackages: ['better-sqlite3', 'sharp'],
  experimental: {
    // Runtime route caches must not modify files in the signed app bundle.
    ...(process.env.DESKTOP_PACKAGE_BUILD === '1' ? { isrFlushToDisk: false } : {}),
    middlewareClientMaxBodySize: '30mb',
    serverActions: {
      bodySizeLimit: "20mb",
    },
  },
};

export default nextConfig;
