import OpenAI from 'openai';
import { APIConnectionError, APIError } from 'openai';
import type {
  ChatCompletion,
  ChatCompletionChunk,
  ChatCompletionCreateParams,
} from 'openai/resources/chat/completions/completions';
import type { Stream } from 'openai/streaming';
import { createUnifiedGroundedCompletion, getConfiguredProvider, isUnifiedApiCallError, type VendorProvider } from './unified.js';

const primaryApiKey = process.env.UPSTREAM_API_KEY ?? 'missing-upstream-key';
const configuredTimeout = Number(process.env.UPSTREAM_TIMEOUT_MS ?? 15_000);
const upstreamTimeout = Number.isSafeInteger(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : 15_000;
const localFallbackTimeout = 120_000;

export const primaryClient = new OpenAI({
  baseURL: process.env.UPSTREAM_BASE_URL ?? 'https://api.openai.com/v1',
  apiKey: primaryApiKey,
  timeout: upstreamTimeout,
  maxRetries: 0,
});

export const fallbackClient = new OpenAI({
  baseURL: process.env.FALLBACK_BASE_URL ?? 'http://localhost:8080/v1',
  apiKey: process.env.FALLBACK_API_KEY ?? 'local',
  timeout: localFallbackTimeout,
  maxRetries: 0,
});

export type GroundedCompletionResult = ChatCompletion | Stream<ChatCompletionChunk> | AsyncIterable<ChatCompletionChunk>;

export interface GroundedCompletionOptions {
  primary?: OpenAI;
  fallback?: OpenAI;
  /** Disable local failover for controlled evaluations that require the primary model. */
  allowFallback?: boolean;
  provider?: VendorProvider;
  cachePrefixTokens?: number;
}

function strictSchemaMode(): string {
  return (process.env.ALV_STRICT_SCHEMA ?? 'auto').toLowerCase();
}

function withJsonObject(request: ChatCompletionCreateParams): ChatCompletionCreateParams {
  return { ...request, response_format: { type: 'json_object' } };
}

function enumSymbols(request: ChatCompletionCreateParams): string[] {
  const responseFormat = request.response_format;
  if (!responseFormat || responseFormat.type !== 'json_schema') return [];
  const schema = responseFormat.json_schema.schema;
  if (!schema || typeof schema !== 'object') return [];
  const properties = (schema as { properties?: unknown }).properties;
  if (!properties || typeof properties !== 'object') return [];
  const referenced = (properties as { referenced_symbols?: unknown }).referenced_symbols;
  if (!referenced || typeof referenced !== 'object') return [];
  const items = (referenced as { items?: unknown }).items;
  if (!items || typeof items !== 'object') return [];
  const values = (items as { enum?: unknown }).enum;
  return Array.isArray(values) && values.every(value => typeof value === 'string') ? values : [];
}

function withGroundingInstruction(request: ChatCompletionCreateParams): ChatCompletionCreateParams {
  const symbols = enumSymbols(request);
  if (symbols.length === 0) return request;
  const instruction = `Grounding constraint: referenced_symbols may contain only these verified active aliases: ${symbols.join(', ')}. Do not emit invalidated, fabricated, or near-miss identifiers.`;
  const messages = request.messages ?? [];
  if (messages.some(message => message.role === 'system' && typeof message.content === 'string' && message.content.includes('Grounding constraint: referenced_symbols'))) return request;
  return { ...request, messages: [{ role: 'system', content: instruction }, ...messages] };
}

function isJsonSchemaRequest(request: ChatCompletionCreateParams): boolean {
  return request.response_format?.type === 'json_schema';
}

function isNetworkFailure(error: unknown): boolean {
  if (error instanceof APIConnectionError) return true;
  if (error instanceof Error) {
    const message = error.message.toUpperCase();
    return message.includes('ECONNREFUSED') || message.includes('ETIMEDOUT');
  }
  return false;
}

function isPrimaryFailoverError(error: unknown): boolean {
  if (isNetworkFailure(error)) return true;
  if (error instanceof APIError) {
    return error.status === 402 || error.status === 429 || (typeof error.status === 'number' && error.status >= 500);
  }
  return false;
}

function shouldFallbackForMissingKey(client: OpenAI, isDefaultPrimary: boolean): boolean {
  if (!isDefaultPrimary || client !== primaryClient) return false;
  return !process.env.UPSTREAM_API_KEY?.trim();
}

function localFallbackEnabled(): boolean {
  return (process.env.ALV_ENABLE_LOCAL_FALLBACK ?? 'false').toLowerCase() === 'true';
}

async function createOnClient(client: OpenAI, request: ChatCompletionCreateParams): Promise<GroundedCompletionResult> {
  const mode = strictSchemaMode();
  const grounded = withGroundingInstruction(request);
  const initial = mode === 'false' && isJsonSchemaRequest(grounded) ? withJsonObject(grounded) : grounded;
  try {
    return await client.chat.completions.create(initial);
  } catch (error) {
    if (mode === 'auto' && error instanceof APIError && error.status === 400 && isJsonSchemaRequest(initial)) {
      return await client.chat.completions.create(withJsonObject(initial));
    }
    throw error;
  }
}

export async function createGroundedCompletion(
  request: ChatCompletionCreateParams,
  options: GroundedCompletionOptions = {},
): Promise<GroundedCompletionResult> {
  // Explicit client injection is retained for deterministic integration tests and
  // OpenAI-compatible deployments that provide their own SDK client instances.
  if (options.primary === undefined && options.fallback === undefined) {
    const provider = options.provider ?? getConfiguredProvider();
    const grounded = withGroundingInstruction(request);
    const allowFallback = options.allowFallback ?? true;
    const missingPrimaryKey = provider === 'openai' && !process.env.UPSTREAM_API_KEY?.trim();
    const useLocal = provider === 'local' || (missingPrimaryKey && allowFallback && localFallbackEnabled());
    const selectedProvider: VendorProvider = useLocal ? 'local' : provider;
    const selectedModel = useLocal ? process.env.FALLBACK_MODEL ?? 'gemma-4-12B-Q4_0' : grounded.model;
    const configuredMode = strictSchemaMode();
    const initial = configuredMode === 'false' && isJsonSchemaRequest(grounded) ? withJsonObject(grounded) : grounded;
    const makeRequest = (activeRequest: ChatCompletionCreateParams, activeProvider: VendorProvider, model: string) =>
      createUnifiedGroundedCompletion({ ...activeRequest, model }, {
        provider: activeProvider,
        cachePrefixTokens: options.cachePrefixTokens ?? 0,
        timeoutMs: upstreamTimeout,
      });
    if (useLocal && provider !== 'local') {
      console.error(`[ALV-GCP] Primary upstream failed; failing over to local GGUF (${process.env.FALLBACK_MODEL ?? 'gemma-4-12B-Q4_0'})`);
    }
    try {
      return await makeRequest(initial, selectedProvider, selectedModel);
    } catch (error) {
      if (configuredMode === 'auto' && isUnifiedApiCallError(error) && error.statusCode === 400 && isJsonSchemaRequest(initial)) {
        try {
          return await makeRequest(withJsonObject(initial), selectedProvider, selectedModel);
        } catch (downgradeError) {
          error = downgradeError;
        }
      }
      const fallbackEligible = error instanceof Error && /ECONNREFUSED|ETIMEDOUT|fetch failed/i.test(error.message)
        || (isUnifiedApiCallError(error) && (error.statusCode === 402 || error.statusCode === 429 || (error.statusCode !== undefined && error.statusCode >= 500)));
      if (!allowFallback || !localFallbackEnabled() || selectedProvider === 'local' || !fallbackEligible) throw error;
      console.error(`[ALV-GCP] Primary upstream failed; failing over to local GGUF (${process.env.FALLBACK_MODEL ?? 'gemma-4-12B-Q4_0'})`);
      try {
        return await makeRequest(initial, 'local', process.env.FALLBACK_MODEL ?? 'gemma-4-12B-Q4_0');
      } catch (fallbackError) {
        throw new Error('[ALV-GCP] Both primary upstream and local GGUF fallback failed; verify provider credentials and FALLBACK_BASE_URL.', { cause: fallbackError });
      }
    }
  }
  const primary = options.primary ?? primaryClient;
  const fallback = options.fallback ?? fallbackClient;
  const usingDefaultPrimary = options.primary === undefined;
  const allowFallback = options.allowFallback ?? true;

  if (allowFallback && localFallbackEnabled() && shouldFallbackForMissingKey(primary, usingDefaultPrimary)) {
    console.error(`[ALV-GCP] Primary upstream failed; failing over to local GGUF (${process.env.FALLBACK_MODEL ?? 'gemma-4-12B-Q4_0'})`);
    try {
      return await createOnClient(fallback, {
        ...request,
        model: process.env.FALLBACK_MODEL ?? 'gemma-4-12B-Q4_0',
      });
    } catch (fallbackError) {
      throw new Error('[ALV-GCP] Primary upstream credentials are missing and the local GGUF fallback failed; configure UPSTREAM_API_KEY or start FALLBACK_BASE_URL.', { cause: fallbackError });
    }
  }

  try {
    return await createOnClient(primary, request);
  } catch (error) {
    if (!allowFallback || !localFallbackEnabled() || !isPrimaryFailoverError(error)) throw error;
    console.error(`[ALV-GCP] Primary upstream failed; failing over to local GGUF (${process.env.FALLBACK_MODEL ?? 'gemma-4-12B-Q4_0'})`);
    try {
      return await createOnClient(fallback, {
        ...request,
        model: process.env.FALLBACK_MODEL ?? 'gemma-4-12B-Q4_0',
      });
    } catch (fallbackError) {
      throw new Error('[ALV-GCP] Both primary upstream and local GGUF fallback failed; verify network access, UPSTREAM_BASE_URL, and FALLBACK_BASE_URL.', { cause: fallbackError });
    }
  }
}
