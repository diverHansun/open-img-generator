import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

export const repository = 'diverHansun/open-img-generator';

export type Installer = {
  version: string;
  name: string;
  size: number;
  url: string;
  digest: string;
  notes: string;
};

function stableParts(version: string) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('Invalid stable version');
  }
  const parts = version.split('.').map(Number);
  if (!parts.every(Number.isSafeInteger)) throw new Error('Invalid version');
  return parts;
}

export function selectInstaller(
  release: {
    tag_name: string;
    draft: boolean;
    prerelease: boolean;
    body?: string | null;
    assets: { name: string; size: number; digest?: string | null }[];
  },
  current: string,
  platform: string,
  arch: string,
): Installer | 'current' | 'unavailable' {
  if (release.draft || release.prerelease) return 'unavailable';
  const version = release.tag_name.replace(/^v/, '');
  const next = stableParts(version);
  const installed = stableParts(current.split(/[+-]/)[0]);
  const diff = next.findIndex((value, i) => installed[i] !== value);
  if (diff < 0 ? !current.split('+')[0].includes('-') : next[diff] < installed[diff]) {
    return 'current';
  }
  const prefix = `open-img-generator-${version}`;
  const name = platform === 'darwin' && ['arm64', 'x64'].includes(arch)
    ? `${prefix}-${arch}.dmg`
    : platform === 'win32' && arch === 'x64' ? `${prefix}-win-x64-setup.exe` : null;
  if (!name) return 'unavailable';
  const asset = release.assets.find(item => item.name === name);
  if (!asset) return 'unavailable';
  if (!asset.digest || !/^sha256:[a-f0-9]{64}$/.test(asset.digest)
    || !Number.isSafeInteger(asset.size) || asset.size <= 0) {
    throw new Error('Missing installer verification data');
  }
  return {
    version, name, size: asset.size, digest: asset.digest,
    notes: release.body?.trim().slice(0, 4000) ?? '',
    url: `https://github.com/${repository}/releases/download/${release.tag_name}/${name}`,
  };
}

export async function verifyInstaller(file: string, installer: Installer) {
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(file)) {
    size += chunk.length;
    if (size > installer.size) return false;
    hash.update(chunk);
  }
  return size === installer.size && 'sha256:' + hash.digest('hex') === installer.digest;
}
