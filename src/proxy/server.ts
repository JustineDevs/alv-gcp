import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import type {
  ChatCompletionChunk,
  ChatCompletionCreateParams,
  ChatCompletionMessageParam,
} from 'openai/resources/chat/completions/completions';
import { AlvStore } from '../db/schema.js';
import { DeterministicExtractor } from '../ingest/extractor.js';
import { ContextCompiler } from '../context/compiler.js';
import { MultiChannelStreamDeAliaser } from '../stream/dealiaser.js';
import { createGroundedCompletion, type GroundedCompletionResult } from '../upstream/client.js';
import { z } from 'zod';
import type { PromptPayload, Subgraph } from '../context/compiler.js';

const messageSchema = z.custom<ChatCompletionMessageParam>((value) => {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { role?: unknown; content?: unknown };
  const roles = ['system', 'user', 'assistant', 'developer', 'tool', 'function'];
  return typeof candidate.role === 'string' && roles.includes(candidate.role) && (typeof candidate.content === 'string' || candidate.content === null || Array.isArray(candidate.content) || candidate.content === undefined);
}, 'messages must be OpenAI chat message objects');

const responseFormatSchema = z.custom<ChatCompletionCreateParams['response_format']>((value) => {
  if (!value || typeof value !== 'object') return false;
  const type = (value as { type?: unknown }).type;
  return type === 'text' || type === 'json_object' || type === 'json_schema';
}, 'response_format must be an OpenAI response format');

const chatRequestSchema = z.object({
  model: z.string().min(1).optional(),
  messages: z.array(messageSchema).default([]),
  stream: z.boolean().optional(),
  response_format: responseFormatSchema.optional(),
});

function messageText(message: ChatCompletionMessageParam): string {
  return typeof message.content === 'string' ? message.content : '';
}

function isCompletionStream(value: GroundedCompletionResult): value is AsyncIterable<ChatCompletionChunk> {
  const candidate = value as unknown as { [Symbol.asyncIterator]?: unknown };
  return typeof candidate[Symbol.asyncIterator] === 'function';
}

function sseData(chunk: unknown): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(chunk)}\n\n`);
}

function flushedStreamChunks(channels: Map<string, string>): unknown[] {
  const chunks: unknown[] = [];
  for (const [channel, content] of channels) {
    if (content === '') continue;
    if (channel === 'content') {
      chunks.push({ choices: [{ index: 0, delta: { content } }] });
      continue;
    }
    const match = /^tool_(\d+)$/.exec(channel);
    if (!match) continue;
    const index = Number(match[1]);
    if (!Number.isSafeInteger(index)) continue;
    chunks.push({ choices: [{ index: 0, delta: { tool_calls: [{ index, function: { arguments: content } }] } }] });
  }
  return chunks;
}

export function createApp(store = new AlvStore(process.env.ALV_DB_PATH ?? ':memory:')): Hono {
  const app = new Hono();
  const extractor = new DeterministicExtractor(store);
  const compiler = new ContextCompiler(store);
  app.get('/health', c => c.json({ status: 'ok' }));
  app.post('/v1/chat/completions', async c => {
    let body: z.infer<typeof chatRequestSchema>;
    try {
      body = chatRequestSchema.parse(await c.req.json<unknown>());
    } catch (error) {
      return c.json({ error: { message: error instanceof Error ? error.message : 'invalid chat request' } }, 400);
    }
    const messages = body.messages;
    const user = [...messages].reverse().find(m => m.role === 'user');
    const userText = user ? messageText(user) : '';
    const allowedScopes = (c.req.header('x-alv-acl-scopes') ?? process.env.ALV_DEFAULT_ACL_SCOPE ?? 'public').split(',').map(scope => scope.trim()).filter(Boolean);
    let retrieved: Subgraph | undefined;
    let payload: PromptPayload | undefined;
    try {
      await extractor.extractJsonIdentifiers(messages, Date.now(), allowedScopes[0] ?? 'public');
      retrieved = await compiler.retrieveSubgraph(userText, { allowedScopes });
      payload = compiler.buildPromptPayload('You are an ALV-GCP proxy.', retrieved, userText);
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
      if (code !== 'SQLITE_BUSY' && code !== 'SQLITE_LOCKED') throw error;
      console.error('[ALV-GCP] SQLite is busy; forwarding this request without ALV context.');
    }
    const rawTokens = extractor.tokenLength(JSON.stringify(messages));
    const compressedTokens = payload ? extractor.tokenLength(payload.compressed) : rawTokens;
    const saved = rawTokens === 0 ? 0 : ((rawTokens - compressedTokens) / rawTokens) * 100;
    console.error(`[ALV-GCP] write_llm_tokens=0 | raw_tokens=${rawTokens} | compressed_tokens=${compressedTokens} | saved=${saved.toFixed(2)}% | kv_prefix_stable=${payload?.cacheReady ?? false} | prefix_bytes_unchanged=${payload !== undefined}`);
    if (!process.env.UPSTREAM_API_KEY && c.req.header('x-alv-dry-run') === 'true') {
      return c.json({ id: 'dry-run', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: payload?.compressed ?? userText }, finish_reason: 'stop' }] });
    }
    const forwardedMessages: ChatCompletionMessageParam[] = payload ? [
      { role: 'system', content: payload.prefix },
      { role: 'developer', content: payload.compressed },
      ...messages,
    ] : messages;
    const forwarded: ChatCompletionCreateParams = {
      model: body.model ?? process.env.READER_MODEL ?? 'gpt-4o-mini',
      messages: forwardedMessages,
      ...(body.response_format ? { response_format: body.response_format } : {}),
      ...(body.stream === true ? { stream: true as const } : {}),
    };
    if (!body.response_format && payload && !payload.bypassGrammar) {
      forwarded.response_format = {
        type: 'json_schema',
        json_schema: { name: 'alv_gcp_grounded', strict: true, schema: compiler.compileStrictSchema(retrieved?.activeSymbols ?? []) },
      };
    }
    const result = await createGroundedCompletion(forwarded, { cachePrefixTokens: payload?.prefixTokens ?? 0 });
    if (body.stream !== true || !isCompletionStream(result)) return c.json(result);
    const dictionary = new Map(store.getAllSymbolsOrdered().map(row => [`$S${row.symbol_id}`, row.canonical] as const));
    const dealiaser = new MultiChannelStreamDeAliaser(dictionary);
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for await (const chunk of result) {
            const choices = chunk.choices.map((choice, index) => {
              if (index !== 0) return choice;
              const content = typeof choice.delta.content === 'string'
                ? dealiaser.push('content', choice.delta.content)
                : choice.delta.content;
              const toolCalls = choice.delta.tool_calls?.map(toolCall => {
                const argumentsDelta = toolCall.function?.arguments;
                if (typeof argumentsDelta !== 'string') return toolCall;
                return {
                  ...toolCall,
                  function: { ...toolCall.function, arguments: dealiaser.push(`tool_${toolCall.index}`, argumentsDelta) },
                };
              });
              return {
                ...choice,
                delta: {
                  ...choice.delta,
                  ...(content === undefined ? {} : { content }),
                  ...(toolCalls === undefined ? {} : { tool_calls: toolCalls }),
                },
              };
            });
            const completed = choices.some(choice => choice.finish_reason !== null);
            if (completed) {
              for (const trailing of flushedStreamChunks(dealiaser.flushAll())) controller.enqueue(sseData(trailing));
            }
            controller.enqueue(sseData({ ...chunk, choices }));
          }
          for (const trailing of flushedStreamChunks(dealiaser.flushAll())) controller.enqueue(sseData(trailing));
          controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
          controller.close();
        } catch (error) {
          controller.error(error);
        }
      },
    });
    return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } });
  });
  return app;
}

export function startServer(port = Number(process.env.PORT ?? 8787)): ReturnType<typeof serve> {
  return serve({ fetch: createApp().fetch, port });
}
