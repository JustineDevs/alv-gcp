import fs from 'node:fs';
import path from 'node:path';
import Parser from 'tree-sitter';
import TypeScript from 'tree-sitter-typescript';
import Python from 'tree-sitter-python';
import { get_encoding, type TiktokenEncoding } from 'tiktoken';
import { AlvStore, type SymbolKind } from '../db/schema.js';
import { embedText } from './embedder.js';

export interface ExtractionResult { symbolIds: number[]; edgeIds: number[]; }
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
const encoders = new Map<TiktokenEncoding, ReturnType<typeof get_encoding>>();
function sharedEncoder(encoding: TiktokenEncoding): ReturnType<typeof get_encoding> {
  let encoder = encoders.get(encoding);
  if (!encoder) { encoder = get_encoding(encoding); encoders.set(encoding, encoder); }
  return encoder;
}

export class DeterministicExtractor {
  private readonly encoder;
  private readonly ngramCounts = new Map<string, number>();
  constructor(private readonly store: AlvStore, encoding: TiktokenEncoding = 'cl100k_base') { this.encoder = sharedEncoder(encoding); }
  tokenLength(value: string): number { return this.encoder.encode(value, [], []).length; }
  private async register(value: string, kind: SymbolKind, seqId: number, aclScope?: string): Promise<number | undefined> {
    const tokenLen = this.tokenLength(value);
    if (tokenLen < 3) return undefined;
    const id = this.store.upsertSymbol(value, kind, tokenLen, seqId, aclScope);
    // FTS5 is the documented deterministic fallback when hybrid routing is
    // disabled. In that mode ingestion must remain fully offline and must not
    // trigger an uncached Transformers model download on CI or local systems.
    if (process.env.ALV_HYBRID_ROUTING !== 'false') {
      this.store.upsertVector(id, await embedText(value));
    }
    return id;
  }
  async extractCodeAst(filePath: string, sourceCode: string, seqId = Date.now(), aclScope?: string): Promise<ExtractionResult> {
    const ext = path.extname(filePath).toLowerCase();
    const language = ext === '.py' ? Python : TypeScript.typescript;
    const parser = new Parser(); parser.setLanguage(language as unknown as Parser.Language);
    const tree = parser.parse(sourceCode);
    const symbolIds: number[] = []; const edgeIds: number[] = [];
    const fileId = await this.register(filePath, 'FILE', seqId, aclScope);
    if (fileId !== undefined) symbolIds.push(fileId);
    const seen = new Set<string>();
    const walk = async (node: Parser.SyntaxNode): Promise<void> => {
      const type = node.type;
      const nameNode = node.childForFieldName('name');
      if (nameNode && ['function_declaration', 'function_definition', 'class_declaration', 'class_definition', 'method_definition', 'method_declaration'].includes(type)) {
        const name = sourceCode.slice(nameNode.startIndex, nameNode.endIndex);
        if (!seen.has(name)) {
          seen.add(name);
          const id = await this.register(name, 'SYMBOL', seqId, aclScope);
          if (id !== undefined) {
            symbolIds.push(id);
            if (fileId !== undefined) {
              const block = sourceCode.slice(node.startIndex, node.endIndex);
              const parentEdgeId = this.store.insertEdge(fileId, 'PARENT_SECTION', fileId, seqId, `${filePath}\n${block}`, aclScope ? { aclScope } : {});
              edgeIds.push(parentEdgeId);
              edgeIds.push(this.store.insertEdge(fileId, 'DEFINES', id, seqId, `${filePath} defines ${name}`, { ...(aclScope ? { aclScope } : {}), parentEdgeId }));
            }
          }
        }
      }
      if (['import_statement', 'import_from_statement', 'import_declaration'].includes(type)) {
        const imported = sourceCode.slice(node.startIndex, node.endIndex).trim();
        const id = await this.register(imported, 'SYMBOL', seqId, aclScope); if (id !== undefined) { symbolIds.push(id); if (fileId !== undefined) edgeIds.push(this.store.insertEdge(fileId, 'IMPORTS', id, seqId, `${filePath} imports ${imported}`, aclScope ? { aclScope } : {})); }
      }
      for (const child of node.namedChildren) await walk(child);
    };
    await walk(tree.rootNode);
    return { symbolIds: [...new Set(symbolIds)], edgeIds };
  }
  async extractFile(filePath: string, seqId = Date.now(), aclScope?: string): Promise<ExtractionResult> { return this.extractCodeAst(filePath, fs.readFileSync(filePath, 'utf8'), seqId, aclScope); }
  async extractJsonIdentifiers(jsonPayload: unknown, seqId = Date.now(), aclScope?: string): Promise<ExtractionResult> {
    const symbolIds: number[] = [];
    const visit = async (value: unknown): Promise<void> => {
      if (typeof value === 'string') {
        if (/^(?:https?:\/\/|[\w./~-]+\/|0x[0-9a-f]+$)/i.test(value) || value.includes('/') || value.includes('_') || value.length > 8) {
          const id = await this.register(value, 'ENTITY', seqId, aclScope); if (id !== undefined) symbolIds.push(id);
        }
      } else if (Array.isArray(value)) { for (const item of value) await visit(item); }
      else if (value && typeof value === 'object') { for (const [k, v] of Object.entries(value as Record<string, unknown>)) { const id = await this.register(k, 'ENTITY', seqId, aclScope); if (id !== undefined) symbolIds.push(id); await visit(v); } }
    };
    await visit(jsonPayload); return { symbolIds: [...new Set(symbolIds)], edgeIds: [] };
  }
  async extractRecurringNgrams(text: string, minFreq = 2, seqId = Date.now(), aclScope?: string): Promise<ExtractionResult> {
    const words = text.match(/[\p{L}\p{N}_/-]+/gu) ?? []; const symbolIds: number[] = [];
    for (let size = 2; size <= Math.min(6, words.length); size++) for (let i = 0; i + size <= words.length; i++) {
      const phrase = words.slice(i, i + size).join(' '); const count = (this.ngramCounts.get(phrase) ?? 0) + 1; this.ngramCounts.set(phrase, count);
      if (count >= minFreq) { const tokenLen = this.tokenLength(phrase); if (tokenLen >= 3 && tokenLen <= 12) { const id = await this.register(phrase, 'NGRAM', seqId, aclScope); if (id !== undefined) symbolIds.push(id); } }
    }
    return { symbolIds: [...new Set(symbolIds)], edgeIds: [] };
  }
}
