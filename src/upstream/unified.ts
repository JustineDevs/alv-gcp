import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import {
  APICallError,
  Output,
  generateText,
  jsonSchema,
  streamText,
  tool,
  type LanguageModel,
  type ModelMessage,
  type SystemModelMessage,
  type ToolSet,
} from 'ai';
import type {
  ChatCompletion,
  ChatCompletionChunk,
  ChatCompletionCreateParams,
  ChatCompletionMessageParam,
} from 'openai/resources/chat/completions/completions';
import { randomUUID } from 'node:crypto';

export type VendorProvider = 'openai' | 'anthropic' | 'gemini' | 'local';

export interface UnifiedProviderConfig {
  provider: VendorProvider;
  apiKey?: string;
  baseURL?: string;
}

export interface UnifiedCompletionOptions {
  provider: VendorProvider;
  cachePrefixTokens?: number;
  config?: Partial<UnifiedProviderConfig>;
  timeoutMs?: number;
}

function configuredProvider(): VendorProvider {
  const value = (process.env.ALV_UPSTREAM_PROVIDER ?? 'openai').toLowerCase();
  if (value === 'openai' || value === 'anthropic' || value === 'gemini' || value === 'local') return value;
  throw new Error(`ALV_UPSTREAM_PROVIDER must be openai, anthropic, gemini, or local; received ${JSON.stringify(value)}`);
}

export function getConfiguredProvider(): VendorProvider {
  return configuredProvider();
}

function providerConfig(provider: VendorProvider, override: Partial<UnifiedProviderConfig> = {}): UnifiedProviderConfig {
  const defaults: Record<VendorProvider, UnifiedProviderConfig> = {
    openai: { provider, apiKey: process.env.UPSTREAM_API_KEY ?? 'missing-upstream-key', baseURL: process.env.UPSTREAM_BASE_URL ?? 'https://api.openai.com/v1' },
    anthropic: { provider, apiKey: process.env.ANTHROPIC_API_KEY ?? 'missing-anthropic-key', baseURL: process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com/v1' },
    gemini: { provider, apiKey: process.env.GEMINI_API_KEY ?? 'missing-gemini-key', baseURL: process.env.GEMINI_BASE_URL ?? 'https://generativelanguage.googleapis.com/v1beta' },
    local: { provider, apiKey: process.env.FALLBACK_API_KEY ?? 'local', baseURL: process.env.FALLBACK_BASE_URL ?? 'http://localhost:8080/v1' },
  };
  return { ...defaults[provider], ...override, provider };
}

function createModel(config: UnifiedProviderConfig, modelId: string): LanguageModel {
  const apiKey = config.apiKey ?? 'missing-api-key';
  switch (config.provider) {
    case 'openai': return createOpenAI({ apiKey, ...(config.baseURL === undefined ? {} : { baseURL: config.baseURL }) }).chat(modelId);
    case 'anthropic': return createAnthropic({ apiKey, ...(config.baseURL === undefined ? {} : { baseURL: config.baseURL }) })(modelId);
    case 'gemini': return createGoogleGenerativeAI({ apiKey, ...(config.baseURL === undefined ? {} : { baseURL: config.baseURL }) })(modelId);
    case 'local': return createOpenAICompatible({ name: 'local', apiKey, baseURL: config.baseURL ?? 'http://localhost:8080/v1', includeUsage: true, supportsStructuredOutputs: true }).chatModel(modelId);
  }
}

function contentText(content: ChatCompletionMessageParam['content']): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n');
}

function anthropicCacheFloor(modelId: string, configuredFloor: number): number {
  const model = modelId.toLowerCase();
  const documentedFloor = model.includes('opus-4-5') || model.includes('haiku-4-5') ? 4_096
    : model.includes('haiku-3-5') || model.includes('haiku-3') ? 2_048
    : 1_024;
  return Math.max(configuredFloor, documentedFloor);
}

function modelPrompt(request: ChatCompletionCreateParams, provider: VendorProvider, cachePrefixTokens: number): { instructions?: SystemModelMessage[]; messages: ModelMessage[] } {
  const cacheFloor = Number(process.env.ALV_CACHE_FLOOR_TOKENS ?? 1_024);
  const providerCacheFloor = provider === 'anthropic' ? anthropicCacheFloor(request.model, cacheFloor) : cacheFloor;
  let markedSystemMessage = false;
  const instructions: SystemModelMessage[] = [];
  const messages: ModelMessage[] = [];
  for (const message of request.messages) {
    if (message.role === 'system' || message.role === 'developer') {
      const content = contentText(message.content);
      if (provider === 'anthropic' && !markedSystemMessage && cachePrefixTokens >= providerCacheFloor && message.role === 'system') {
        instructions.push({ role: 'system', content, providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } });
        markedSystemMessage = true;
      } else {
        instructions.push({ role: 'system', content });
      }
      continue;
    }
    if (message.role === 'user') {
      messages.push({ role: 'user', content: contentText(message.content) });
      continue;
    }
    if (message.role === 'assistant') {
      const text = typeof message.content === 'string' ? message.content : '';
      const calls = message.tool_calls?.filter(call => call.type === 'function').map(call => {
        const input: unknown = JSON.parse(call.function.arguments || '{}');
        return { type: 'tool-call' as const, toolCallId: call.id, toolName: call.function.name, input };
      }) ?? [];
      messages.push(calls.length > 0 ? { role: 'assistant', content: [...(text ? [{ type: 'text' as const, text }] : []), ...calls] } : { role: 'assistant', content: text });
      continue;
    }
    if (message.role === 'tool') {
      messages.push({ role: 'tool', content: [{ type: 'tool-result', toolCallId: message.tool_call_id, toolName: message.tool_call_id, output: { type: 'text', value: contentText(message.content) } }] });
      continue;
    }
    if (message.role === 'function') {
      messages.push({ role: 'tool', content: [{ type: 'tool-result', toolCallId: message.name, toolName: message.name, output: { type: 'text', value: contentText(message.content) } }] });
    }
  }
  return { ...(instructions.length === 0 ? {} : { instructions }), messages };
}

function modelTools(request: ChatCompletionCreateParams): ToolSet | undefined {
  const functions = request.tools?.flatMap(candidate => candidate.type === 'function' ? [candidate.function] : []) ?? [];
  if (functions.length === 0) return undefined;
  const result: ToolSet = {};
  for (const fn of functions) {
    result[fn.name] = tool({ ...(fn.description === undefined ? {} : { description: fn.description }), inputSchema: jsonSchema(fn.parameters) as never });
  }
  return result;
}

function jsonOutput(request: ChatCompletionCreateParams, provider: VendorProvider): ReturnType<typeof Output.object<unknown>> | undefined {
  if (request.response_format?.type === 'json_object') return Output.json();
  if (request.response_format?.type !== 'json_schema') return undefined;
  const schema = request.response_format.json_schema.schema;
  if (schema === undefined) return undefined;
  const safeSchema = (provider === 'gemini' ? stripEmptyEnums(schema) : schema) as Record<string, unknown>;
  return Output.object({ schema: jsonSchema<unknown>(safeSchema) as never });
}

function stripEmptyEnums(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripEmptyEnums);
  if (!value || typeof value !== 'object') return value;
  const entries = Object.entries(value).flatMap(([key, child]) => {
    if (key === 'enum' && Array.isArray(child) && child.length === 0) return [];
    return [[key, stripEmptyEnums(child)] as const];
  });
  return Object.fromEntries(entries);
}

function finishReason(reason: string): ChatCompletion.Choice['finish_reason'] {
  if (reason === 'length') return 'length';
  if (reason === 'tool-calls') return 'tool_calls';
  if (reason === 'content-filter') return 'content_filter';
  return 'stop';
}

function usageShape(usage: { inputTokens?: number | undefined; outputTokens?: number | undefined; inputTokenDetails?: { cacheReadTokens?: number | undefined } | undefined }): NonNullable<ChatCompletion['usage']> {
  const promptTokens = usage.inputTokens ?? 0;
  const completionTokens = usage.outputTokens ?? 0;
  const cached = usage.inputTokenDetails?.cacheReadTokens ?? 0;
  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: promptTokens + completionTokens,
    ...(cached > 0 ? { prompt_tokens_details: { cached_tokens: cached } } : {}),
  };
}

function callSettings(request: ChatCompletionCreateParams, timeoutMs: number, provider: VendorProvider): { maxOutputTokens?: number; temperature?: number; topP?: number; stopSequences?: string[]; abortSignal: AbortSignal; tools?: ToolSet; toolChoice?: 'auto' | 'none' | 'required' | { type: 'tool'; toolName: string }; output?: ReturnType<typeof Output.object<unknown>> } {
  const stopSequences = typeof request.stop === 'string' ? [request.stop] : request.stop ?? undefined;
  const maxOutputTokens = request.max_completion_tokens ?? request.max_tokens;
  const output = request.response_format?.type === 'json_schema' || request.response_format?.type === 'json_object' ? jsonOutput(request, provider) : undefined;
  const toolChoice = typeof request.tool_choice === 'string'
    ? request.tool_choice === 'required' ? 'required' : request.tool_choice === 'none' ? 'none' : 'auto'
    : request.tool_choice?.type === 'function' ? { type: 'tool' as const, toolName: request.tool_choice.function.name } : undefined;
  return {
    ...(maxOutputTokens == null ? {} : { maxOutputTokens }),
    ...(request.temperature == null ? {} : { temperature: request.temperature }),
    ...(request.top_p == null ? {} : { topP: request.top_p }),
    ...(stopSequences === undefined ? {} : { stopSequences }),
    abortSignal: AbortSignal.timeout(timeoutMs),
    ...(modelTools(request) === undefined ? {} : { tools: modelTools(request) as ToolSet }),
    ...(toolChoice === undefined ? {} : { toolChoice }),
    ...(output === undefined ? {} : { output }),
  };
}

function chatCompletion(request: ChatCompletionCreateParams, result: Awaited<ReturnType<typeof generateText>>): ChatCompletion {
  const toolCalls = result.toolCalls.map(call => ({
    id: call.toolCallId,
    type: 'function' as const,
    function: { name: call.toolName, arguments: JSON.stringify(call.input) },
  }));
  const message: ChatCompletion.Choice['message'] = {
    role: 'assistant',
    content: result.text || null,
    refusal: null,
    ...(toolCalls.length === 0 ? {} : { tool_calls: toolCalls }),
  };
  const usage = usageShape(result.usage);
  return {
    id: result.response.id ?? `chatcmpl-${randomUUID()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1_000),
    model: result.response.modelId || request.model,
    choices: [{ index: 0, finish_reason: toolCalls.length ? 'tool_calls' : finishReason(result.finishReason), logprobs: null, message }],
    ...(usage === undefined ? {} : { usage }),
  };
}

function chunk(id: string, model: string, delta: ChatCompletionChunk.Choice.Delta, finish?: ChatCompletionChunk.Choice['finish_reason']): ChatCompletionChunk {
  return {
    id,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1_000),
    model,
    choices: [{ index: 0, delta, finish_reason: finish ?? null, logprobs: null }],
  };
}

async function* openAIStream(request: ChatCompletionCreateParams, options: UnifiedCompletionOptions, model: LanguageModel): AsyncIterable<ChatCompletionChunk> {
  const prompt = modelPrompt(request, options.provider, options.cachePrefixTokens ?? 0);
  const result = streamText({ model, ...prompt, ...callSettings(request, options.timeoutMs ?? 15_000, options.provider) });
  const id = `chatcmpl-${randomUUID()}`;
  const outputModel = request.model;
  const toolIndexes = new Map<string, number>();
  for await (const part of result.fullStream) {
    if (part.type === 'text-delta' && part.text.length > 0) {
      yield chunk(id, outputModel, { content: part.text });
      continue;
    }
    if (part.type === 'tool-input-start') {
      const index = toolIndexes.size;
      toolIndexes.set(part.id, index);
      yield chunk(id, outputModel, { tool_calls: [{ index, id: part.id, type: 'function', function: { name: part.toolName, arguments: '' } }] });
      continue;
    }
    if (part.type === 'tool-input-delta') {
      const index = toolIndexes.get(part.id);
      if (index !== undefined) yield chunk(id, outputModel, { tool_calls: [{ index, function: { arguments: part.delta } }] });
      continue;
    }
    if (part.type === 'finish') {
      const usage = usageShape(await result.usage);
      yield { id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1_000), model: outputModel, choices: [], ...(usage === undefined ? {} : { usage }) };
      yield chunk(id, outputModel, {}, finishReason(part.finishReason));
    }
  }
}

export async function createUnifiedGroundedCompletion(
  request: ChatCompletionCreateParams,
  options: UnifiedCompletionOptions,
): Promise<ChatCompletion | AsyncIterable<ChatCompletionChunk>> {
  const config = providerConfig(options.provider, options.config);
  const model = createModel(config, request.model);
  if (request.stream === true) return openAIStream(request, options, model);
  const settings = callSettings(request, options.timeoutMs ?? 15_000, options.provider);
  const result = await generateText({ model, ...modelPrompt(request, options.provider, options.cachePrefixTokens ?? 0), ...settings });
  return chatCompletion(request, result);
}

export function isUnifiedApiCallError(error: unknown): error is APICallError {
  return APICallError.isInstance(error);
}
