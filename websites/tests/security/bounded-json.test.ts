import { describe, expect, it } from 'vitest';
import { MAX_JSON_BYTES, readJson } from '../../lib/validation/read-json';

const json = (body: string, headers: Record<string, string> = {}) => new Request('http://localhost/api/test', {
  method: 'POST', body, headers: { 'content-type': 'application/json', ...headers },
});

describe('Bounded JSON parsing', () => {
  it('accepts a valid payload exactly at the byte boundary', async () => {
    const body = JSON.stringify('a'.repeat(MAX_JSON_BYTES - 2));
    expect((await readJson(json(body))).success).toBe(true);
  });
  it('returns 413 for an oversized payload without a length header', async () => {
    const result = await readJson(json(JSON.stringify('a'.repeat(MAX_JSON_BYTES))));
    expect(result.success).toBe(false);
    if (!result.success) expect(result.response.status).toBe(413);
  });
  it('checks bytes rather than JavaScript string length for Arabic text', async () => {
    const result = await readJson(json(JSON.stringify('ش'.repeat(MAX_JSON_BYTES / 2))));
    expect(result.success).toBe(false);
    if (!result.success) expect(result.response.status).toBe(413);
  });
  it('rejects a declared oversized body before reading its stream', async () => {
    const request = json('{}', { 'content-length': String(MAX_JSON_BYTES + 1) });
    const result = await readJson(request);
    if (result.success) throw new Error('Expected 413');
    expect(result.response.status).toBe(413);
    expect(request.bodyUsed).toBe(false);
  });
  it('does not trust a forged smaller content-length', async () => {
    const result = await readJson(json(JSON.stringify('a'.repeat(MAX_JSON_BYTES)), { 'content-length': '2' }));
    if (result.success) throw new Error('Expected 413');
    expect(result.response.status).toBe(413);
  });
  it('preserves multibyte characters split across chunks', async () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ name: 'شركة' }));
    const stream = new ReadableStream<Uint8Array>({ start(controller) {
      for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
      controller.close();
    } });
    const request = new Request('http://localhost/api/test', {
      method: 'POST', body: stream, duplex: 'half',
    } as RequestInit & { duplex: string });
    expect(await readJson(request)).toEqual({ success: true, data: { name: 'شركة' } });
  });
  it('preserves a controlled 400 for malformed JSON', async () => {
    const result = await readJson(json('{'));
    if (result.success) throw new Error('Expected 400');
    expect(result.response.status).toBe(400);
  });
});
