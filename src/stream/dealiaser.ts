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

/** Keeps independent delimiter buffers for prose and parallel tool arguments. */
export class MultiChannelStreamDeAliaser {
  private readonly channels = new Map<string, StreamDeAliaser>();

  constructor(private readonly dictionary: Map<string, string>) {}

  public push(channel: string, chunk: string): string {
    let dealiaser = this.channels.get(channel);
    if (!dealiaser) {
      dealiaser = new StreamDeAliaser(this.dictionary);
      this.channels.set(channel, dealiaser);
    }
    return dealiaser.push(chunk);
  }

  public flush(channel: string): string {
    const dealiaser = this.channels.get(channel);
    if (!dealiaser) return '';
    const result = dealiaser.flush();
    this.channels.delete(channel);
    return result;
  }

  public flushAll(): Map<string, string> {
    const flushed = new Map<string, string>();
    for (const [channel, dealiaser] of this.channels) {
      flushed.set(channel, dealiaser.flush());
    }
    this.channels.clear();
    return flushed;
  }

  public get activeChannels(): string[] {
    return [...this.channels.keys()];
  }
}
