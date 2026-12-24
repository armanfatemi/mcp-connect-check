// What a terminal acts on instead of showing: control characters (C0, DEL, C1),
// and characters that change the direction or hide, such as the "tag" ones that
// only programs see. The joiners U+200C and U+200D stay: Persian, Hindi and
// other languages are written with them.
const UNSAFE = /[\x00-\x1f\x7f-\x9f\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff\u{e0000}-\u{e007f}]/gu;

/** Text from someone else on one line of a terminal. */
export const printable = (s: string) => s.replace(UNSAFE, '?');
/** The same for text of several lines. */
export const printableLines = (s: string) => s.replace(UNSAFE, (c) => (c === '\n' ? c : '?'));
/** JSON escapes only C0 itself. The value stays the same. */
export const printableJson = (json: string) => json.replace(UNSAFE, (c) => (c === '\n' ? c : c.split('').map((x) => `\\u${x.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')));
