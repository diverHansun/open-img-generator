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
