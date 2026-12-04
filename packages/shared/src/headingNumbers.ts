// Outline numbers for template headings: 1, 1.1, 1.1.1 … in numbers, letters or roman
// numerals, with words around them ("Section #"), set by hand or counted without showing.

export const NUMBER_STYLES = ['decimal', 'upper-alpha', 'lower-alpha', 'upper-roman', 'lower-roman'] as const;
export type NumberStyle = (typeof NUMBER_STYLES)[number];
export const NUMBER_STYLE_LABELS: Record<NumberStyle, string> = {
  decimal: '1, 2, 3',
  'upper-alpha': 'A, B, C',
  'lower-alpha': 'a, b, c',
  'upper-roman': 'I, II, III',
  'lower-roman': 'i, ii, iii',
};

export const NUMBER_FORMAT_MAX = 40;
// A number set by hand: one part per level, ending at the heading's own ("2.1" on a level 2 heading).
export const NUMBER_START_PATTERN = /^\d{1,4}(\.\d{1,4}){0,3}$/;

// A numbered heading's settings (all optional).
export interface HeadingNumbering {
  style?: NumberStyle;      // how this level counts (default 1, 2, 3)
  format?: string;          // the number's text: the last # is the number ("Section #", "#.", "(#)"); default "#"
  levelOnly?: boolean;      // only this level's count ("b"), not the whole outline ("2.b")
  start?: string;           // sets the number ("2.1", or "4" for this level only); the next headings count on from it
  hidden?: boolean;         // counts, but shows no number: headings under it still number from it
}

const ROMAN: [number, string][] = [
  [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
  [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
];

// One level's count in a style. Letters go A … Z, AA, AB …; counts that letters or roman
// numerals can't write (0, or past 3999 in roman numerals) stay digits.
export function countText(n: number, style: NumberStyle): string {
  if (style === 'decimal' || n < 1) return String(n);
  let out = '';
  if (style === 'upper-alpha' || style === 'lower-alpha') {
    for (let v = n; v > 0; v = Math.floor((v - 1) / 26)) out = String.fromCharCode(65 + ((v - 1) % 26)) + out;
  } else {
    if (n > 3999) return String(n);
    let v = n;
    for (const [value, letters] of ROMAN) for (; v >= value; v -= value) out += letters;
  }
  return style.startsWith('lower') ? out.toLowerCase() : out;
}

// The number in its format: the last # stands for it, so "Item ##" reads "Item #4".
export function formatNumber(format: string | undefined, number: string): string {
  const at = format?.lastIndexOf('#') ?? -1;
  return format && at >= 0 ? format.slice(0, at) + number + format.slice(at + 1) : number;
}

// The count at each level so far, with the style it was counted in.
export type Outline = ({ value: number; style: NumberStyle } | undefined)[];

// Counts a numbered heading at `level` and returns its number as printed, or undefined
// when its number is hidden. Deeper levels start again under it.
export function nextHeadingNumber(outline: Outline, level: number, numbering: HeadingNumbering = {}): string | undefined {
  const style = numbering.style ?? 'decimal';
  const here = level - 1;
  const set = numbering.start?.split('.').map(Number).slice(-level);
  if (set) {
    set.forEach((value, i) => {
      const at = level - set.length + i;
      outline[at] = { value, style: at === here ? style : outline[at]?.style ?? 'decimal' };
    });
  } else {
    outline[here] = { value: (outline[here]?.value ?? 0) + 1, style };
  }
  outline.length = level;
  if (numbering.hidden) return undefined;
  const levels = numbering.levelOnly ? [outline[here]] : Array.from({ length: level }, (_, i) => outline[i]);
  return formatNumber(numbering.format, levels.map(c => countText(c?.value ?? 0, c?.style ?? 'decimal')).join('.'));
}
