import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { get_encoding } from 'tiktoken';
import { AlvStore } from '../src/db/schema.js';
import { ContextCompiler } from '../src/context/compiler.js';
import { MultiChannelStreamDeAliaser } from '../src/stream/dealiaser.js';

const encoder = get_encoding('cl100k_base');

describe('vendor conformance invariants', () => {
  it('bypasses cold prose and aliases repeated AST paths only with positive economics', () => {
    const store = new AlvStore(':memory:');
    try {
      const prose = 'A customer prefers an afternoon appointment.';
      const proseId = store.upsertSymbol(prose, 'NGRAM', encoder.encode(prose, [], []).length, 1);
      const proseRow = store.getAllSymbolsOrdered().find(row => row.symbol_id === proseId);
      if (!proseRow) throw new Error('missing prose fixture');
      const compiler = new ContextCompiler(store, 6_000, 1_024);
      const cold = compiler.buildPromptPayload('Ground all claims.', { activeSymbols: [proseRow], contextSnippets: [], allowedScopes: ['cold'] }, prose);
      expect(cold.bypassVocabulary).toBe(true);
      expect(cold.compiledTokens).toBeLessThanOrEqual(cold.rawTokens);

      const path = 'src/billing/refunds/verifyRefundSettlement.ts';
      const id = store.upsertSymbol(path, 'FILE', encoder.encode(path, [], []).length, 2);
      const pathRow = store.getAllSymbolsOrdered().find(row => row.symbol_id === id);
      if (!pathRow) throw new Error('missing AST fixture');
      const repeated = Array.from({ length: 40 }, () => path).join('\n');
      const warm = new ContextCompiler(store, 6_000, 1_024).buildPromptPayload('Refactor verified AST paths.', { activeSymbols: [pathRow], contextSnippets: [repeated], allowedScopes: ['ast'] }, repeated);
      expect(warm.aliasEconomics.find(row => row.symbol_id === id)?.net_savings).toBeGreaterThan(0);
      expect(warm.aliasEconomics.find(row => row.symbol_id === id)?.admitted).toBe(true);
      expect(warm.compressed).toContain(`$S${id}`);
    } finally { store.close(); }
  });

  it('keeps interleaved tool argument buffers independent from prose and each other', () => {
    const dealiase = new MultiChannelStreamDeAliaser(new Map([['$S1', 'src/auth/verifyToken.ts'], ['$S12', 'settlement_identifier'], ['$S123', 'long_account_identifier']]));
    const output = new Map<string, string>();
    const push = (channel: string, value: string): void => { output.set(channel, `${output.get(channel) ?? ''}${dealiase.push(channel, value)}`); };
    for (const [channel, text] of [['content', 'Using $S1 and $S123.'], ['tool_0', '{"path":"$S1","code":"$S12"}'], ['tool_1', '{"ledger":"$S123","amount":"$50.00"}']] as const) {
      for (const char of text) push(channel, char);
    }
    for (const [channel, rest] of dealiase.flushAll()) output.set(channel, `${output.get(channel) ?? ''}${rest}`);
    expect(output.get('content')).toContain('src/auth/verifyToken.ts');
    expect(output.get('tool_0')).toContain('settlement_identifier');
    expect(output.get('tool_1')).toContain('$50.00');
    expect([output.get('content') ?? '', output.get('tool_0') ?? '', output.get('tool_1') ?? ''].join('')).not.toMatch(/\$S\d+/);
    expect(() => JSON.parse(output.get('tool_0') ?? '')).not.toThrow();
    expect(() => JSON.parse(output.get('tool_1') ?? '')).not.toThrow();
  });

  it('executes the offline conformance runner and records VP-01 through VP-05', async () => {
    const result = spawnSync('pnpm', ['verify:vendors', '--provider', 'local', '--mock-conform'], { encoding: 'utf8', timeout: 120_000 });
    expect(result.status, result.stderr).toBe(0);
    const proof = JSON.parse(await readFile('results/vendor_conformance_proof.json', 'utf8')) as { status: string; proofs: Array<{ id: string; status: string }> };
    expect(proof.status).toBe('PASS');
    expect(proof.proofs.map(item => item.id)).toEqual(['VP-01', 'VP-02', 'VP-03', 'VP-04', 'VP-05']);
    expect(proof.proofs.every(item => item.status === 'PASS')).toBe(true);
  });
});
