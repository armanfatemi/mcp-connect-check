// Finding a known message in what someone pasted. It also runs in the browser,
// so that the pasted text stays there. No imports.

/** Lower case, without punctuation, addresses and reference IDs, so that quoting does not matter. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/https?:\/\/[^\s"'<>]+|\bofid_\w+/g, ' ')
    .replace(/['’‘`´]/g, '')
    .replace(/\bcould not\b/g, 'couldnt')
    .replace(/\bdoes not\b/g, 'doesnt')
    .replace(/\bdid not\b/g, 'didnt')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function pattern(phrase: string): RegExp {
  return new RegExp(`\\b${phrase.replace(/ \* /g, ' (?:.{0,80} )?').replace(/\*/g, '\\w*')}\\b`);
}

/** Every entry with a phrase in the text, exact messages first, then the longest match. */
export function findMatches<T extends { kind: string; match: string[] }>(entries: T[], text: string): T[] {
  const t = normalize(text);
  return entries
    .map((e) => ({ e, length: Math.max(0, ...e.match.filter((p) => pattern(p).test(t)).map((p) => p.length)) }))
    .filter((x) => x.length > 0)
    .sort((a, b) => Number(a.e.kind === 'symptom') - Number(b.e.kind === 'symptom') || b.length - a.length)
    .map((x) => x.e);
}
