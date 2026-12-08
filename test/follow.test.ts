import { describe, expect, it } from 'vitest';
import { followIds, MAX_FOLLOW } from '../src/lib/follow';

const wire = (id: string) => [[2, id], null, 0, null, null];

describe('followIds', () => {
  it('keeps only ids that travel in the same payload', () => {
    expect(followIds(['A', 'B', 'X'], [wire('A'), wire('B')])).toEqual(['A', 'B']);
  });
  it('ignores malformed hints and wires', () => {
    expect(followIds(null, [wire('A')])).toEqual([]);
    expect(followIds('A', [wire('A')])).toEqual([]);
    expect(followIds([1, {}, 'A'], [wire('A'), 'junk', [null]])).toEqual(['A']);
    expect(followIds(['A'], null)).toEqual([]);
  });
  it('drops repeats and caps how many', () => {
    const ids = Array.from({ length: 12 }, (_, i) => `C${i}`);
    expect(followIds([...ids, ...ids], ids.map(wire))).toHaveLength(MAX_FOLLOW);
    expect(followIds(['A', 'A'], [wire('A')])).toEqual(['A']);
  });
});
