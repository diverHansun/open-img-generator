import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { POST as postUpload } from '../../src/app/api/uploads/route';
import { POST as postGeneration } from '../../src/app/api/generations/route';
import type { GenerationInput, SubmitGenerationParams } from '../../src/lib/job-engine/types';

export const seedream = { provider: 'doubao', model: 'doubao-seedream-4-0-20260415' } as const;

export function payload(inputs: GenerationInput[], overrides: Partial<SubmitGenerationParams> = {}): SubmitGenerationParams {
  return {
    targets: [seedream], mode: 'image-to-image', sessionId: 'default-session',
    clientRequestId: randomUUID(), prompt: '画星空', inputs, ...overrides,
  };
}

export function post(body: unknown, handler = postGeneration) {
  return handler(new Request('http://localhost/api/generations', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'image-input-test' },
    body: JSON.stringify(body),
  }));
}

export async function upload(number: number, role: GenerationInput['role'] = 'reference', data?: Buffer): Promise<GenerationInput> {
  const bytes = data ?? await sharp({ create: { width: 64, height: 64, channels: 3, background: 'red' } }).png().toBuffer();
  const res = await postUpload(new Request('http://localhost/api/uploads?projectId=default-project', {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(bytes),
  }));
  if (res.status !== 201) throw new Error('Upload fixture failed');
  const { id } = await res.json();
  return { source: 'uploaded', id, role, number };
}
