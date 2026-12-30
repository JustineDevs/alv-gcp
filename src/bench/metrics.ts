export function tokenSavings(raw: number, compressed: number): number { return raw <= 0 ? 0 : ((raw - compressed) / raw) * 100; }
export function prefixHitPct(prefixes: string[]): number { if (prefixes.length < 2) return 100; const first = prefixes[0] ?? ''; return prefixes.slice(1).filter(p => p.startsWith(first)).length / (prefixes.length - 1) * 100; }
