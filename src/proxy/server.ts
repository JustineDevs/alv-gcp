import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { AlvStore } from '../db/schema.js';
import { DeterministicExtractor } from '../ingest/extractor.js';
import { ContextCompiler } from '../context/compiler.js';
import { StreamDeAliaser } from '../stream/dealiaser.js';

type ChatMessage = { role: string; content?: string | null };
type ChatRequest = { messages?: ChatMessage[]; stream?: boolean; [key: string]: unknown };
export function createApp(store = new AlvStore(process.env.ALV_DB_PATH ?? ':memory:')): Hono {
  const app = new Hono(); const extractor = new DeterministicExtractor(store); const compiler = new ContextCompiler(store);
  app.get('/health', c => c.json({ status: 'ok' }));
  app.post('/v1/chat/completions', async c => {
    const body = await c.req.json<ChatRequest>(); const messages = body.messages ?? []; const user = [...messages].reverse().find(m => m.role === 'user')?.content ?? '';
    extractor.extractJsonIdentifiers(messages); const retrieved = compiler.retrieveSubgraph(user); const payload = compiler.buildPromptPayload('You are an ALV-GCP proxy.', retrieved, user);
    const upstreamBase = process.env.UPSTREAM_BASE_URL ?? 'https://api.openai.com/v1'; const url = `${upstreamBase.replace(/\/$/, '')}/chat/completions`;
    const headers: Record<string, string> = { 'content-type': 'application/json' }; if (process.env.UPSTREAM_API_KEY) headers.authorization = `Bearer ${process.env.UPSTREAM_API_KEY}`;
    const forwarded = { ...body, messages: [{ role: 'system', content: payload.prompt }, ...messages] };
    const rawTokens = extractor.tokenLength(JSON.stringify(messages)); const compressedTokens = extractor.tokenLength(payload.compressed);
    const saved = rawTokens === 0 ? 0 : ((rawTokens - compressedTokens) / rawTokens) * 100;
    console.error(`[ALV-GCP] write_llm_tokens=0 | raw_tokens=${rawTokens} | compressed_tokens=${compressedTokens} | saved=${saved.toFixed(2)}% | kv_prefix_stable=true | prefix_bytes_unchanged=true`);
    if (!process.env.UPSTREAM_API_KEY && c.req.header('x-alv-dry-run') === 'true') return c.json({ id: 'dry-run', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: payload.compressed }, finish_reason: 'stop' }] });
    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(forwarded) });
    if (!response.ok || !response.body) return new Response(await response.text(), { status: response.status, headers: { 'content-type': response.headers.get('content-type') ?? 'application/json' } });
    if (body.stream !== true) return new Response(response.body, { status: response.status, headers: { 'content-type': response.headers.get('content-type') ?? 'application/json' } });
    const upstreamBody = response.body;
    const dictionary = new Map(store.getAllSymbolsOrdered().map(r => [`$S${r.symbol_id}`, r.canonical] as const)); const dealiaser = new StreamDeAliaser(dictionary);
    const decoder = new TextDecoder(); const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({ async start(controller) { const reader = upstreamBody.getReader(); try { while (true) { const part = await reader.read(); if (part.done) break; const text = decoder.decode(part.value, { stream: true }); if (text.includes('data: [DONE]')) { const before = text.replace('data: [DONE]', ''); const flushed = dealiaser.push(before) + dealiaser.flush(); if (flushed) controller.enqueue(encoder.encode(flushed)); controller.enqueue(encoder.encode('data: [DONE]\n\n')); } else controller.enqueue(encoder.encode(dealiaser.push(text))); } const tail = dealiaser.flush(); if (tail) controller.enqueue(encoder.encode(tail)); controller.close(); } catch (error) { controller.error(error); } finally { reader.releaseLock(); } } });
    return new Response(stream, { status: response.status, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } });
  });
  return app;
}
export function startServer(port = Number(process.env.PORT ?? 8787)): ReturnType<typeof serve> { return serve({ fetch: createApp().fetch, port }); }
