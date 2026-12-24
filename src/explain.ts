// From an error message to its likely causes, and the documents made from the
// same list.
import { ERRORS, type KnownError, type LikelyCause } from './errors.ts';
import { wrap } from './report.ts';

const OWNER: Record<string, string> = { 'claude-ai-mcp': 'anthropics', 'claude-code': 'anthropics', codex: 'openai' };

/** "claude-ai-mcp#1320" to its address. A full URL stays as it is. */
export function issueUrl(ref: string): string {
  const m = ref.match(/^([\w-]+)#(\d+)$/);
  return m ? `https://github.com/${OWNER[m[1]]}/${m[1]}/issues/${m[2]}` : ref;
}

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

/** Every known message or symptom in the text, exact messages first, then the longest match. */
export function findErrors(text: string): KnownError[] {
  const t = normalize(text);
  return ERRORS.map((e) => ({ e, length: Math.max(0, ...e.match.filter((p) => pattern(p).test(t)).map((p) => p.length)) }))
    .filter((x) => x.length > 0)
    .sort((a, b) => Number(a.e.kind === 'symptom') - Number(b.e.kind === 'symptom') || b.length - a.length)
    .map((x) => x.e);
}

function support(c: LikelyCause): string {
  if (c.confirmed.length) return `confirmed in ${c.confirmed.length} ${c.confirmed.length === 1 ? 'report' : 'reports'}`;
  return `not confirmed in a report we read; ${c.basis}`;
}

const GENERAL = 'npx mcp-connect-check fix URL';
const URL_NOTE = 'URL is the address of your MCP server, such as https://your-server.example.com/mcp';

export function explain(text: string): { found: boolean; text: string } {
  const [e, ...others] = findErrors(text);
  if (!e) {
    return {
      found: false,
      text: `This message is not in the list, so its causes are not known here.

The check does not need the message. It connects the way the host does and stops at
the first problem:

  ${GENERAL}

${URL_NOTE}.
Add --host claude-code, chatgpt, cursor, vscode or codex if it is not Claude.

Messages in the list:
${ERRORS.map((x) => `  ${x.heading}`).join('\n')}
`,
    };
  }
  const out = [e.heading, '', wrap(`Shown by: ${e.app}`, '  '), wrap(`When: ${e.when}`, '  '), ''];
  out.push(e.causes.some((c) => c.confirmed.length) ? 'Likely causes, the most often confirmed first. It can be any of them:' : 'Possible causes. No report we read has a confirmed one:', '');
  e.causes.forEach((c, i) => {
    out.push(`  ${i + 1}. ${wrap(c.text, '     ').trimStart()}`, wrap(`(${support(c)})`, '     '));
    for (const r of c.confirmed.slice(0, 2)) out.push(`     ${issueUrl(r)}`);
  });
  out.push('', 'What the message does not tell you:', '', wrap(e.notSaid, '  '), '');
  out.push('Run this next:', '', `  ${e.run}`, '', wrap(`${URL_NOTE}.`, '  '), wrap(e.then, '  '), '');
  if (others.length) out.push('Your text also matches:', ...others.map((x) => `  ${x.heading}`), '');
  out.push(`All sources: https://github.com/armanfatemi/mcp-connect-check/blob/main/docs/errors.md#${anchor(e.heading)}`, `Sources read on ${e.checked}.`, '');
  return { found: true, text: out.join('\n') };
}

/** The anchor GitHub gives a heading. */
export function anchor(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

const link = (ref: string) => (ref.startsWith('http') ? `<${ref}>` : `[${ref}](${issueUrl(ref)})`);
const byKind = (kind: KnownError['kind']) => ERRORS.filter((e) => e.kind === kind);

export function errorsMarkdown(): string {
  const section = (e: KnownError) => {
    const out = [`## ${e.heading}`, ''];
    if (e.full) out.push(`> ${e.full}`, '');
    out.push(`**Shown by:** ${e.app}`, '', `**When:** ${e.when}`, '', '**Likely causes:**', '');
    e.causes.forEach((c, i) => out.push(`${i + 1}. ${c.text} *(${support(c)}${c.confirmed.length ? `: ${c.confirmed.map(link).join(', ')}` : ''})*`));
    out.push('', `**What it does not tell you:** ${e.notSaid}`, '', '**Run this next:**', '', '```sh', e.run, '```', '', e.then, '');
    out.push(`**Seen in:** ${e.seen.map(link).join(', ')}. **Docs:** ${e.docs.map(link).join(', ')}. Read on ${e.checked}.`, '');
    return out.join('\n');
  };
  const list = (kind: KnownError['kind']) => byKind(kind).map((e) => `- [${e.heading.replace(/[[\]]/g, '\\$&')}](#${anchor(e.heading)})`);
  return `<!-- Made from src/errors.ts by scripts/errors-doc.ts. Do not edit by hand. -->

# Error messages and their causes

Find the message you see. In a terminal, \`npx mcp-connect-check explain "<message>"\`
shows the same text.

One message can have many causes. They are listed by how many reports confirmed
each one: the reporter found it, or a maintainer named it. These are small
numbers from the threads we read, not a measure of how common a cause is.

In the commands, \`URL\` is the address of your MCP server, such as
\`https://your-server.example.com/mcp\`.

Messages:

${list('message').join('\n')}

No message, but a symptom:

${list('symptom').join('\n')}

${ERRORS.map(section).join('\n')}`;
}

export function errorsTable(): string {
  const rows = ERRORS.map((e) => {
    const causes = e.causes.slice(0, 3).map((c) => c.short).join('; ');
    return `| [${e.heading.replace(/[[\]]/g, '\\$&')}](docs/errors.md#${anchor(e.heading)}) | ${causes} | \`${e.run.replace('npx mcp-connect-check ', '')}\` |`;
  });
  return ['| You see | Likely causes | Run `npx mcp-connect-check` with |', '|---|---|---|', ...rows].join('\n');
}

const START = '<!-- errors:start, made from src/errors.ts by scripts/errors-doc.ts -->';
const END = '<!-- errors:end -->';

/** The README with a fresh table between its two markers. */
export function withTable(readme: string): string {
  const [from, to] = [readme.indexOf(START), readme.indexOf(END)];
  if (from < 0 || to < from) throw new Error('README.md has lost its errors:start and errors:end markers');
  return `${readme.slice(0, from + START.length)}\n${errorsTable()}\n${readme.slice(to)}`;
}
