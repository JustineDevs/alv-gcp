import { describe, expect, it } from 'vitest';
import { StreamDeAliaser } from '../src/stream/dealiaser.js';
describe('StreamDeAliaser', () => {
  it('handles split aliases', () => { const d = new StreamDeAliaser(new Map([['$S12', 'canonical_12']])); expect(['$', 'S', '1', '2', ' '].map(c => d.push(c)).join('') + d.flush()).toBe('canonical_12 '); });
  it('handles adjacent aliases', () => { const d = new StreamDeAliaser(new Map([['$S1', 'one'], ['$S2', 'two']])); expect(d.push('$S1/$S2') + d.flush()).toBe('one/two'); });
  it('leaves fake dollar amounts', () => { const d = new StreamDeAliaser(new Map([['$S1', 'one']])); expect(d.push('$50.00') + d.flush()).toBe('$50.00'); });
  it('flushes eof aliases', () => { const d = new StreamDeAliaser(new Map([['$S1', 'one']])); expect(d.push('$S1') + d.flush()).toBe('one'); });
});
