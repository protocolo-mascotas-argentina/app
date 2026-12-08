import { describe, expect, it } from 'vitest';
import { pruneChecked } from '../src/lib/checked';

describe('pruneChecked', () => {
  it('keeps marks only for cases still held', () => {
    expect(pruneChecked({ a: 1, b: 2, c: 3 }, ['a', 'c', 'd'])).toEqual({ a: 1, c: 3 });
  });
});
