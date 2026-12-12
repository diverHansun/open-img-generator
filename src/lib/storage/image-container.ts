export function imageContentTypeFromMagic(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

// A decoder may recover pixels even when a required final chunk is missing.
// Bytes beyond the declared container end can be legitimate camera metadata.
export function hasCompleteImageContainer(bytes: Buffer, contentType: string, size = bytes.length): boolean {
  if (contentType === 'image/webp') return bytes.length >= 8 && bytes.readUInt32LE(4) + 8 <= size;
  if (contentType !== 'image/png') return true;
  for (let pos = 8; pos + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(pos);
    if (pos + length + 12 > bytes.length) return false;
    if (bytes.readUInt32BE(pos + 4) === 0x49454e44) return length === 0;
    pos += length + 12;
  }
  return false;
}
