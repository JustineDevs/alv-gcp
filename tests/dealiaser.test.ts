import { describe, expect, it } from 'vitest';
import { MultiChannelStreamDeAliaser, StreamDeAliaser } from '../src/stream/dealiaser.js';
describe('StreamDeAliaser', () => {
  it('handles split aliases', () => { const d = new StreamDeAliaser(new Map([['$S12', 'canonical_12']])); expect(['$', 'S', '1', '2', ' '].map(c => d.push(c)).join('') + d.flush()).toBe('canonical_12 '); });
  it('handles adjacent aliases', () => { const d = new StreamDeAliaser(new Map([['$S1', 'one'], ['$S2', 'two']])); expect(d.push('$S1/$S2') + d.flush()).toBe('one/two'); });
  it('leaves fake dollar amounts', () => { const d = new StreamDeAliaser(new Map([['$S1', 'one']])); expect(d.push('$50.00') + d.flush()).toBe('$50.00'); });
  it('flushes eof aliases', () => { const d = new StreamDeAliaser(new Map([['$S1', 'one']])); expect(d.push('$S1') + d.flush()).toBe('one'); });
  it('keeps interleaved tool argument channels independent', () => {
    const d = new MultiChannelStreamDeAliaser(new Map([
      ['$S1', 'src/auth/verify.ts'], ['$S12', 'src/auth/session.ts'], ['$S123', 'src/auth/token.ts'],
    ]));
    let prose = d.push('content', 'Working on $S1');
    const tool0 = d.push('tool_0', '{"path":"$S12');
    const tool1 = d.push('tool_1', '{"price":"$50.00","path":"$S123');
    prose += d.push('content', ' and $S123.');
    const tool0Tail = d.push('tool_0', '"}');
    const tool1Tail = d.push('tool_1', '"}');
    const flushed = d.flushAll();
    prose += flushed.get('content') ?? '';
    const args0 = tool0 + tool0Tail + (flushed.get('tool_0') ?? '');
    const args1 = tool1 + tool1Tail + (flushed.get('tool_1') ?? '');
    expect(prose).toBe('Working on src/auth/verify.ts and src/auth/token.ts.');
    expect(JSON.parse(args0)).toEqual({ path: 'src/auth/session.ts' });
    expect(JSON.parse(args1)).toEqual({ price: '$50.00', path: 'src/auth/token.ts' });
    expect(d.activeChannels).toEqual([]);
  });
});
