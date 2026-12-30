import fs from 'node:fs';
import path from 'node:path';
import Parser from 'tree-sitter';
import TypeScript from 'tree-sitter-typescript';
import Python from 'tree-sitter-python';
import { get_encoding, type TiktokenEncoding } from 'tiktoken';
import { AlvStore, type SymbolKind } from '../db/schema.js';

export interface ExtractionResult { symbolIds: number[]; edgeIds: number[]; }
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export class DeterministicExtractor {
  private readonly encoder;
  private readonly ngramCounts = new Map<string, number>();
  constructor(private readonly store: AlvStore, encoding: TiktokenEncoding = 'cl100k_base') { this.encoder = get_encoding(encoding); }
  tokenLength(value: string): number { return this.encoder.encode(value).length; }
  private register(value: string, kind: SymbolKind, seqId: number): number | undefined {
    const tokenLen = this.tokenLength(value);
    if (tokenLen < 3) return undefined;
    return this.store.upsertSymbol(value, kind, tokenLen, seqId);
  }
  extractCodeAst(filePath: string, sourceCode: string, seqId = Date.now()): ExtractionResult {
    const ext = path.extname(filePath).toLowerCase();
    const language = ext === '.py' ? Python : TypeScript.typescript;
    const parser = new Parser(); parser.setLanguage(language as unknown as Parser.Language);
    const tree = parser.parse(sourceCode);
    const symbolIds: number[] = []; const edgeIds: number[] = [];
    const fileId = this.register(filePath, 'FILE', seqId);
    if (fileId !== undefined) symbolIds.push(fileId);
    const seen = new Set<string>();
    const walk = (node: Parser.SyntaxNode): void => {
      const type = node.type;
      const nameNode = node.childForFieldName('name');
      if (nameNode && ['function_declaration', 'function_definition', 'class_declaration', 'class_definition', 'method_definition', 'method_declaration'].includes(type)) {
        const name = sourceCode.slice(nameNode.startIndex, nameNode.endIndex);
        if (!seen.has(name)) { seen.add(name); const id = this.register(name, 'SYMBOL', seqId); if (id !== undefined) { symbolIds.push(id); if (fileId !== undefined) edgeIds.push(this.store.insertEdge(fileId, 'DEFINES', id, seqId, `${filePath} defines ${name}`)); } }
      }
      if (['import_statement', 'import_from_statement', 'import_declaration'].includes(type)) {
        const imported = sourceCode.slice(node.startIndex, node.endIndex).trim();
        const id = this.register(imported, 'SYMBOL', seqId); if (id !== undefined) { symbolIds.push(id); if (fileId !== undefined) edgeIds.push(this.store.insertEdge(fileId, 'IMPORTS', id, seqId, `${filePath} imports ${imported}`)); }
      }
      for (const child of node.namedChildren) walk(child);
    };
    walk(tree.rootNode);
    return { symbolIds: [...new Set(symbolIds)], edgeIds };
  }
  extractFile(filePath: string, seqId = Date.now()): ExtractionResult { return this.extractCodeAst(filePath, fs.readFileSync(filePath, 'utf8'), seqId); }
  extractJsonIdentifiers(jsonPayload: unknown, seqId = Date.now()): ExtractionResult {
    const symbolIds: number[] = [];
    const visit = (value: unknown): void => {
      if (typeof value === 'string') {
        if (/^(?:https?:\/\/|[\w./~-]+\/|0x[0-9a-f]+$)/i.test(value) || value.includes('/') || value.includes('_') || value.length > 8) {
          const id = this.register(value, 'ENTITY', seqId); if (id !== undefined) symbolIds.push(id);
        }
      } else if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') Object.entries(value as Record<string, unknown>).forEach(([k, v]) => { const id = this.register(k, 'ENTITY', seqId); if (id !== undefined) symbolIds.push(id); visit(v); });
    };
    visit(jsonPayload); return { symbolIds: [...new Set(symbolIds)], edgeIds: [] };
  }
  extractRecurringNgrams(text: string, minFreq = 2, seqId = Date.now()): ExtractionResult {
    const words = text.match(/[\p{L}\p{N}_/-]+/gu) ?? []; const symbolIds: number[] = [];
    for (let size = 2; size <= Math.min(6, words.length); size++) for (let i = 0; i + size <= words.length; i++) {
      const phrase = words.slice(i, i + size).join(' '); const count = (this.ngramCounts.get(phrase) ?? 0) + 1; this.ngramCounts.set(phrase, count);
      if (count >= minFreq) { const tokenLen = this.tokenLength(phrase); if (tokenLen >= 3 && tokenLen <= 12) { const id = this.store.upsertSymbol(phrase, 'NGRAM', tokenLen, seqId); symbolIds.push(id); } }
    }
    return { symbolIds: [...new Set(symbolIds)], edgeIds: [] };
  }
}
