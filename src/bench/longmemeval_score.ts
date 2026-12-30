import fs from 'node:fs';
import path from 'node:path';
import { createGroundedCompletion } from '../upstream/client.js';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions/completions';

interface Reference { question_id: string; question_type: string; question: string; answer: string; }
interface Prediction { question_id: string; hypothesis: string; mode: string; question_type: string; answer_session_recall: number; retrieved_sessions: number; context_tokens: number; prompt_tokens: number; prefix_stability_pct?: number | 'NA'; elapsed_ms: number; model: string; api_prompt_tokens?: number; api_completion_tokens?: number; }
interface Judgment { question_id: string; mode: string; autoeval_label: { model: string; label: boolean; raw: string }; }
const input = process.argv[2] ?? 'data/longmemeval_s_cleaned.json';
const dir = path.resolve(process.env.ALV_LONGMEM_OUTPUT_DIR ?? 'results/longmemeval_real');
const predictionsPath = path.join(dir, 'predictions.jsonl');
const judgmentsPath = path.join(dir, 'judgments.jsonl');
const model = process.env.READER_MODEL ?? 'gpt-4o-mini';
const concurrencyArg = process.argv.find(value => value.startsWith('--concurrency='));
const concurrency = concurrencyArg ? Math.max(1, Math.min(16, Number(concurrencyArg.slice('--concurrency='.length)))) : 8;

function readJsonLines<T>(file: string): T[] { return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line) as T) : []; }
function judgePrompt(record: Reference, response: string): string {
  const abstention = record.question_id.includes('_abs');
  if (abstention) return `I will give you an unanswerable question, an explanation, and a response from a model. Please answer yes if the model correctly identifies the question as unanswerable. The model could say that the information is incomplete, or some other information is given but the asked information is not.\n\nQuestion: ${record.question}\n\nExplanation: ${record.answer}\n\nModel Response: ${response}\n\nDoes the model correctly identify the question as unanswerable? Answer yes or no only.`;
  const prefix = 'I will give you a question, a correct answer, and a response from a model. Please answer yes if the response contains the correct answer. Otherwise, answer no. If the response is equivalent to the correct answer or contains all the intermediate steps to get the answer, you should also answer yes. If the response only contains a subset of the information required by the answer, answer no.';
  let extra = '';
  if (record.question_type === 'temporal-reasoning') extra = ' In addition, do not penalize off-by-one errors for the number of days. If the question asks for the number of days/weeks/months, etc., and the model makes off-by-one errors, the response is still correct.';
  if (record.question_type === 'knowledge-update') extra = ' If the response contains some previous information along with an updated answer, consider it correct as long as the updated answer is the required answer.';
  if (record.question_type === 'single-session-preference') return `I will give you a question, a rubric for desired personalized response, and a response from a model. Please answer yes if the response satisfies the desired response. Otherwise, answer no. The model does not need to reflect all the points in the rubric. The response is correct as long as it recalls and utilizes the user's personal information correctly.\n\nQuestion: ${record.question}\n\nRubric: ${record.answer}\n\nModel Response: ${response}\n\nIs the model response correct? Answer yes or no only.`;
  return `${prefix}${extra}\n\nQuestion: ${record.question}\n\nCorrect Answer: ${record.answer}\n\nModel Response: ${response}\n\nIs the model response correct? Answer yes or no only.`;
}
function append(file: string, value: unknown): void { fs.appendFileSync(file, `${JSON.stringify(value)}\n`); }
function csv(value: string | number): string { const text = String(value); return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text; }

async function main(): Promise<void> {
  if (!process.env.UPSTREAM_API_KEY) throw new Error('UPSTREAM_API_KEY is required for official LongMemEval scoring');
  const refs = JSON.parse(fs.readFileSync(input, 'utf8')) as Reference[];
  const byId = new Map(refs.map(record => [record.question_id, record]));
  const predictions = readJsonLines<Prediction>(predictionsPath);
  const priorJudgments = readJsonLines<Judgment>(judgmentsPath);
  const existing = new Set(priorJudgments.filter(item => item.autoeval_label.raw.trim() !== '').map(item => `${item.mode}:${item.question_id}`));
  if (predictions.length === 0) throw new Error(`no predictions found at ${predictionsPath}`);
  const jobs = predictions.filter(prediction => !existing.has(`${prediction.mode}:${prediction.question_id}`));
  let next = 0;
  let done = existing.size;
  let firstError: Error | undefined;
  const workers = Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (next < jobs.length) {
      const prediction = jobs[next];
      next += 1;
      if (!prediction) continue;
      try {
        const reference = byId.get(prediction.question_id);
        if (!reference) throw new Error(`prediction question_id is absent from official reference data: ${prediction.question_id}`);
        let judgedAnswer = prediction.hypothesis;
        if (prediction.mode === 'alv_gcp_full' || prediction.mode === 'alv_gcp_no_aliasing' || prediction.mode === 'alv_gcp_mutable_prefix') {
          try {
            const parsed: unknown = JSON.parse(judgedAnswer);
            if (parsed && typeof parsed === 'object' && 'answer' in parsed && typeof parsed.answer === 'string') judgedAnswer = parsed.answer;
          } catch { /* retain malformed output so the benchmark judge evaluates the actual response */ }
        }
        const messages: ChatCompletionMessageParam[] = [{ role: 'user', content: judgePrompt(reference, judgedAnswer) }];
        let result: Awaited<ReturnType<typeof createGroundedCompletion>> | undefined;
        let lastError: unknown;
        for (let attempt = 0; attempt < 6; attempt += 1) {
          try { result = await createGroundedCompletion({ model, messages, temperature: 0, max_completion_tokens: 128, reasoning_effort: 'none', stream: false }); break; }
          catch (error) {
            lastError = error;
            const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : 0;
            const fallbackUnavailable = error instanceof Error && error.message.startsWith('[ALV-GCP] Both primary upstream and local GGUF fallback failed;');
            const retryable = !fallbackUnavailable && (status === 429 || status >= 500 || error instanceof TypeError || (error instanceof Error && /ECONNREFUSED|ETIMEDOUT|network/i.test(error.message)));
            if (!retryable || attempt === 5) throw error;
            await new Promise(resolve => setTimeout(resolve, Math.min(30_000, 1000 * (2 ** attempt))));
          }
        }
        if (!result) throw lastError instanceof Error ? lastError : new Error('primary judge request failed after retries');
        if (!('choices' in result)) throw new Error('scoring call unexpectedly returned a stream');
        const raw = result.choices[0]?.message.content?.trim() ?? '';
        const judgment: Judgment = { question_id: prediction.question_id, mode: prediction.mode, autoeval_label: { model: result.model, label: raw.toLowerCase().includes('yes'), raw } };
        append(judgmentsPath, judgment);
        existing.add(`${prediction.mode}:${prediction.question_id}`);
        done += 1;
        console.log(`scored=${done}/${predictions.length} mode=${prediction.mode} question_id=${prediction.question_id} label=${judgment.autoeval_label.label}`);
      } catch (error) { firstError ??= error instanceof Error ? error : new Error(String(error)); console.error(`judge failed: ${firstError.message}`); }
    }
  });
  await Promise.all(workers);
  if (firstError) throw firstError;
  const judgmentsByKey = new Map<string, Judgment>();
  for (const judgment of readJsonLines<Judgment>(judgmentsPath)) judgmentsByKey.set(`${judgment.mode}:${judgment.question_id}`, judgment);
  const judgments = [...judgmentsByKey.values()];
  const summary = new Map<string, { correct: number; count: number; evidenceRecall: number; contextTokens: number; promptTokens: number; latencyMs: number; apiPromptTokens: number; apiCompletionTokens: number; prefixStability: number; prefixCount: number; readerModels: Set<string>; judgeModels: Set<string> }>();
  const predictionByKey = new Map(predictions.map(row => [`${row.mode}:${row.question_id}`, row]));
  for (const judgment of judgments) {
    const prediction = predictionByKey.get(`${judgment.mode}:${judgment.question_id}`);
    if (!prediction) continue;
    for (const group of [judgment.mode, `${judgment.mode}:${prediction.question_type}`]) {
      const item = summary.get(group) ?? { correct: 0, count: 0, evidenceRecall: 0, contextTokens: 0, promptTokens: 0, latencyMs: 0, apiPromptTokens: 0, apiCompletionTokens: 0, prefixStability: 0, prefixCount: 0, readerModels: new Set<string>(), judgeModels: new Set<string>() };
      item.correct += Number(judgment.autoeval_label.label);
      item.count += 1;
      item.evidenceRecall += prediction.answer_session_recall;
      item.contextTokens += prediction.context_tokens;
      item.promptTokens += prediction.prompt_tokens;
      item.latencyMs += prediction.elapsed_ms;
      item.apiPromptTokens += prediction.api_prompt_tokens ?? prediction.prompt_tokens;
      item.apiCompletionTokens += prediction.api_completion_tokens ?? 0;
      item.readerModels.add(prediction.model);
      item.judgeModels.add(judgment.autoeval_label.model);
      if (typeof prediction.prefix_stability_pct === 'number') { item.prefixStability += prediction.prefix_stability_pct; item.prefixCount += 1; }
      summary.set(group, item);
    }
  }
  const csvPath = path.join(dir, 'summary.csv');
  const headers = ['group', 'accuracy_pct', 'count', 'mean_answer_session_recall_pct', 'mean_context_tokens', 'mean_prompt_tokens', 'api_prompt_tokens_total', 'api_completion_tokens_total', 'mean_prefix_byte_stability_pct', 'mean_end_to_end_latency_ms', 'reader_model', 'judge_model'];
  const lines = [headers.join(',')];
  for (const [group, item] of summary) lines.push([group, (item.correct / item.count * 100).toFixed(2), item.count, (item.evidenceRecall / item.count).toFixed(2), (item.contextTokens / item.count).toFixed(2), (item.promptTokens / item.count).toFixed(2), item.apiPromptTokens, item.apiCompletionTokens, item.prefixCount === 0 ? 'NA' : (item.prefixStability / item.prefixCount).toFixed(2), (item.latencyMs / item.count).toFixed(2), [...item.readerModels].join('+'), [...item.judgeModels].join('+')].map(csv).join(','));
  fs.writeFileSync(csvPath, `${lines.join('\n')}\n`);
  console.log(`official_longmemeval_accuracy_csv=${csvPath}`);
}
await main();
