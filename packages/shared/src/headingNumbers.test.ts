import { describe, expect, it } from 'vitest';
import { countText, formatNumber, nextHeadingNumber, type Outline } from './headingNumbers';

describe('countText', () => {
  it('counts in numbers, letters and roman numerals', () => {
    expect([1, 2, 12].map(n => countText(n, 'decimal'))).toEqual(['1', '2', '12']);
    expect([1, 2, 26, 27, 28, 52, 53, 702, 703].map(n => countText(n, 'upper-alpha'))).toEqual(['A', 'B', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
    expect([1, 3].map(n => countText(n, 'lower-alpha'))).toEqual(['a', 'c']);
    expect([1, 4, 9, 14, 40, 90, 400, 1994, 3999].map(n => countText(n, 'upper-roman')))
      .toEqual(['I', 'IV', 'IX', 'XIV', 'XL', 'XC', 'CD', 'MCMXCIV', 'MMMCMXCIX']);
    expect([1, 2, 3, 4].map(n => countText(n, 'lower-roman'))).toEqual(['i', 'ii', 'iii', 'iv']);
  });

  it('falls back to digits where letters and roman numerals have no way to write the count', () => {
    expect(countText(0, 'upper-alpha')).toBe('0');
    expect(countText(0, 'lower-roman')).toBe('0');
    expect(countText(4000, 'upper-roman')).toBe('4000');
  });
});

describe('formatNumber', () => {
  it('puts the number where the last # is', () => {
    expect(formatNumber(undefined, '2.1')).toBe('2.1');
    expect(formatNumber('Section #', '2.1')).toBe('Section 2.1');
    expect(formatNumber('#.', '3')).toBe('3.');
    expect(formatNumber('(#)', 'b')).toBe('(b)');
    expect(formatNumber('Item ##', '4')).toBe('Item #4');
  });
});

describe('nextHeadingNumber', () => {
  const run = (headings: [level: 1 | 2 | 3 | 4, numbering?: Parameters<typeof nextHeadingNumber>[2]][]) => {
    const outline: Outline = [];
    return headings.map(([level, n]) => nextHeadingNumber(outline, level, n) ?? '-');
  };

  it('numbers in outline order, each level in its own style', () => {
    expect(run([
      [1, { style: 'upper-alpha', format: 'Appendix #:' }],
      [2, { style: 'lower-roman' }],
      [2, { style: 'lower-roman' }],
      [3, { style: 'lower-alpha', format: '(#)', levelOnly: true }],
      [1, { style: 'upper-alpha', format: 'Appendix #:' }],
      [2],
    ])).toEqual(['Appendix A:', 'A.i', 'A.ii', '(a)', 'Appendix B:', 'B.1']);
  });

  it('counts a hidden number, so headings under it number from it', () => {
    expect(run([
      [1, { hidden: true, start: '2' }],
      [2], [2],
      [1, { hidden: true }],
      [2],
    ])).toEqual(['-', '2.1', '2.2', '-', '3.1']);
  });

  it('sets a number by hand and counts on from it', () => {
    expect(run([
      [2, { start: '2.1' }],
      [2],
      [3],
      [2, { start: '5' }],
      [1],
      [2],
    ])).toEqual(['2.1', '2.2', '2.2.1', '2.5', '3', '3.1']);
  });

  it('shows a level not numbered yet as 0', () => {
    expect(run([[2], [2]])).toEqual(['0.1', '0.2']);
  });
});
