export class StreamDeAliaser {
  private buffer = '';
  constructor(private readonly dictionary: Map<string, string>) {}
  public push(chunk: string): string {
    this.buffer += chunk; let output = ''; let i = 0;
    while (i < this.buffer.length) {
      if (this.buffer[i] !== '$') { output += this.buffer[i]; i++; continue; }
      const remaining = this.buffer.slice(i);
      if (remaining === '$' || remaining === '$S') break;
      if (/^\$S\d+$/.test(remaining)) break;
      const match = remaining.match(/^\$S(\d+)(?!\d)/);
      if (match) { const token = `$S${match[1]}`; output += this.dictionary.get(token) ?? token; i += token.length; continue; }
      output += '$'; i++;
    }
    this.buffer = this.buffer.slice(i); return output;
  }
  public flush(): string {
    if (!this.buffer) return '';
    const match = this.buffer.match(/^\$S(\d+)$/);
    const out = match ? (this.dictionary.get(`$S${match[1]}`) ?? this.buffer) : this.buffer;
    this.buffer = ''; return out;
  }
}
