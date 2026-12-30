export function tokenSavings(raw: number, compressed: number): number { return raw <= 0 ? 0 : ((raw - compressed) / raw) * 100; }
export function prefixHitPct(prefixes: string[]): number {
  if (prefixes.length < 2) return 100;
  let stable = 0;
  for (let index = 1; index < prefixes.length; index += 1) {
    const previous = prefixes[index - 1] ?? '';
    const current = prefixes[index] ?? '';
    if (current.startsWith(previous)) stable += 1;
  }
  return stable / (prefixes.length - 1) * 100;
}

export function entityHallucinationPct(output: string, activeEntities: string[], forbiddenEntities: string[]): number {
  const active = new Set(activeEntities.filter(entity => output.includes(entity)));
  const forbidden = new Set(forbiddenEntities.filter(entity => output.includes(entity)));
  const observed = active.size + forbidden.size;
  return observed === 0 ? 0 : forbidden.size / observed * 100;
}

export function temporalAccuracyPct(output: string, activeEntities: string[], forbiddenEntities: string[]): number {
  const active = new Set(activeEntities.filter(entity => output.includes(entity)));
  const forbidden = new Set(forbiddenEntities.filter(entity => output.includes(entity)));
  const observed = active.size + forbidden.size;
  return observed === 0 ? 100 : active.size / observed * 100;
}
