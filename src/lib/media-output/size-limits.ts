// An 8K Nano Banana 3 image covers roughly 67 megapixels. Allow an 8-bit
// RGBA PNG even when its pixels do not compress well, plus container overhead.
export const MAX_8K_IMAGE_BYTES = 264 * 1024 * 1024;
export const MAX_8K_INLINE_JSON_BYTES = Math.ceil(MAX_8K_IMAGE_BYTES / 3) * 4 + 2 * 1024 * 1024;
