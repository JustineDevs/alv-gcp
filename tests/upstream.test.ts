import http from 'node:http';
import OpenAI from 'openai';
import { afterEach, describe, expect, it } from 'vitest';
import { createGroundedCompletion } from '../src/upstream/client.js';

const servers: http.Server[] = [];

async function listen(handler: http.RequestListener): Promise<{ server: http.Server; url: string }> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('mock server did not expose a TCP address');
  return { server, url: `http://127.0.0.1:${address.port}/v1` };
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))));
});

describe('dual-tier upstream client', () => {
  it('fails over from an HTTP 503 primary to the local fallback', async () => {
    process.env.ALV_ENABLE_LOCAL_FALLBACK = 'true';
    const primary = await listen((_request, response) => {
      response.writeHead(503, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'primary unavailable' } }));
    });
    const fallback = await listen((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        id: 'fallback-completion',
        object: 'chat.completion',
        created: 1,
        model: 'gemma-4-12B-Q4_0',
        choices: [{ index: 0, message: { role: 'assistant', content: '{"ok":true}' }, finish_reason: 'stop' }],
      }));
    });
    const primaryClient = new OpenAI({ baseURL: primary.url, apiKey: 'test-primary' });
    const fallbackClient = new OpenAI({ baseURL: fallback.url, apiKey: 'local' });
    const result = await createGroundedCompletion({
      model: 'gpt-test',
      messages: [{ role: 'user', content: 'hello' }],
      stream: false,
    }, { primary: primaryClient, fallback: fallbackClient });
    expect('choices' in result).toBe(true);
    if ('choices' in result) expect(result.choices[0]?.message.content).toBe('{"ok":true}');
  });

  it('fails over from a primary HTTP 402 credit/budget rejection when fallback is enabled', async () => {
    process.env.ALV_ENABLE_LOCAL_FALLBACK = 'true';
    const primary = await listen((_request, response) => {
      response.writeHead(402, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'primary account credits exhausted' } }));
    });
    const fallback = await listen((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ id: 'local-completion', object: 'chat.completion', created: 1, model: 'gemma-4-12B-Q4_0', choices: [{ index: 0, message: { role: 'assistant', content: 'local answer' }, finish_reason: 'stop' }] }));
    });
    const result = await createGroundedCompletion({
      model: 'gpt-test',
      messages: [{ role: 'user', content: 'hello' }],
      stream: false,
    }, {
      primary: new OpenAI({ baseURL: primary.url, apiKey: 'test-primary', maxRetries: 0 }),
      fallback: new OpenAI({ baseURL: fallback.url, apiKey: 'local', maxRetries: 0 }),
    });
    expect('choices' in result).toBe(true);
    if ('choices' in result) expect(result.choices[0]?.message.content).toBe('local answer');
  });

  it('can enforce primary-only evaluation without touching the fallback', async () => {
    const primary = await listen((_request, response) => {
      response.writeHead(503, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'primary unavailable' } }));
    });
    let fallbackCalls = 0;
    const fallback = await listen((_request, response) => {
      fallbackCalls += 1;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ id: 'unexpected', object: 'chat.completion', created: 1, model: 'local', choices: [{ index: 0, message: { role: 'assistant', content: '{}' }, finish_reason: 'stop' }] }));
    });
    const primaryClient = new OpenAI({ baseURL: primary.url, apiKey: 'test-primary', maxRetries: 0 });
    const fallbackClient = new OpenAI({ baseURL: fallback.url, apiKey: 'local', maxRetries: 0 });
    await expect(createGroundedCompletion({ model: 'gpt-test', messages: [{ role: 'user', content: 'hello' }], stream: false }, { primary: primaryClient, fallback: fallbackClient, allowFallback: false })).rejects.toThrow();
    expect(fallbackCalls).toBe(0);
  });

  it('retries a rejected json_schema request as json_object in auto mode', async () => {
    const bodies: Array<{ response_format?: { type?: string }; messages?: Array<{ role?: string; content?: string }> }> = [];
    const server = await listen(async (request, response) => {
      let raw = '';
      for await (const chunk of request) raw += String(chunk);
      bodies.push(JSON.parse(raw) as { response_format?: { type?: string }; messages?: Array<{ role?: string; content?: string }> });
      if (bodies.length === 1) {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'schema unsupported' } }));
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ id: 'schema-downgraded', object: 'chat.completion', created: 1, model: 'test', choices: [{ index: 0, message: { role: 'assistant', content: '{}' }, finish_reason: 'stop' }] }));
    });
    process.env.ALV_STRICT_SCHEMA = 'auto';
    const client = new OpenAI({ baseURL: server.url, apiKey: 'test', maxRetries: 0 });
    await createGroundedCompletion({
      model: 'test',
      messages: [{ role: 'user', content: 'hello' }],
      response_format: { type: 'json_schema', json_schema: { name: 'test', schema: { type: 'object', properties: { referenced_symbols: { type: 'array', items: { type: 'string', enum: ['$S9'] } } } }, strict: true } },
      stream: false,
    }, { primary: client, fallback: client });
    expect(bodies).toHaveLength(2);
    expect(bodies[0]?.response_format?.type).toBe('json_schema');
    expect(bodies[1]?.response_format?.type).toBe('json_object');
    expect(bodies[1]?.messages?.some(message => message.content?.includes('$S9'))).toBe(true);
  });
});
