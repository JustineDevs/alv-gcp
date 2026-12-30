import { afterEach, describe, expect, it } from 'vitest';
import { AlvStore } from '../src/db/schema.js';
import { createApp } from '../src/proxy/server.js';

const stores: AlvStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  delete process.env.UPSTREAM_API_KEY;
});

describe('proxy input boundary', () => {
  it('rejects malformed chat payloads before the SDK boundary', async () => {
    const store = new AlvStore(':memory:');
    stores.push(store);
    const response = await createApp(store).request('/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'invalid', content: 'hello' }] }) });
    expect(response.status).toBe(400);
  });

  it('keeps deterministic dry-run behavior for validated messages', async () => {
    const store = new AlvStore(':memory:');
    stores.push(store);
    const response = await createApp(store).request('/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', 'x-alv-dry-run': 'true' }, body: JSON.stringify({ model: 'offline', messages: [{ role: 'user', content: 'active_identifier' }] }) });
    expect(response.status).toBe(200);
    expect((await response.json()).object).toBe('chat.completion');
  });
});
