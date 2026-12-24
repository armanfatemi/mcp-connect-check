// The page's own script. It builds every element itself and puts what the
// server said in as text, never as HTML.
import { findMatches } from './match.ts';
import type { Advice, Message, Result, StepView } from './view.ts';
import type { Letter } from './words.ts';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = byId<HTMLFormElement>('form');
const host = byId<HTMLSelectElement>('host');
const address = byId<HTMLInputElement>('url');
const cloud = byId<HTMLInputElement>('cloud');
const button = byId<HTMLButtonElement>('check');
const errorText = byId('error');
const progress = byId('progress');
const line = byId('line');
const result = byId('result');

type Child = Node | string | undefined | false;

function el(tag: string, className: string, ...children: Child[]): HTMLElement {
  const e = document.createElement(tag);
  if (className) e.className = className;
  e.append(...children.filter((c): c is Node | string => !!c));
  return e;
}

function link(url: string): HTMLElement {
  if (!/^https:\/\//.test(url)) return el('span', '', url);
  const a = el('a', '', url.replace(/^https:\/\//, '')) as HTMLAnchorElement;
  a.href = url;
  a.rel = 'noreferrer';
  a.target = '_blank';
  return a;
}
const links = (urls: string[]) => urls.length > 0 && el('ul', 'links', ...urls.map((u) => el('li', '', link(u))));

async function copy(text: string, b: HTMLElement, label: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    return false;
  }
  b.textContent = 'Copied';
  progress.textContent = 'Copied';
  setTimeout(() => {
    b.textContent = label;
    if (progress.textContent === 'Copied') progress.textContent = '';
  }, 2000);
  return true;
}

/** A text to copy, with its button. */
function copyBox(text: string, className: string, label: string, name = label): HTMLElement {
  const pre = el('pre', '', text);
  const b = el('button', '', label) as HTMLButtonElement;
  b.type = 'button';
  b.setAttribute('aria-label', name);
  b.addEventListener('click', async () => {
    if (!(await copy(text, b, label))) getSelection()?.selectAllChildren(pre);
  });
  return el('div', className, pre, b);
}
const code = (text: string, what: string) => copyBox(text, 'code', 'Copy', `Copy ${what}`);
const letter = (l: Letter): Child[] => [
  copyBox(l.text, 'code letter', 'Copy message', `Copy message for ${l.to}`),
  el('p', 'hint', 'Known secrets are removed. Read it through before you send it.'),
];

function recipe(r: Advice['recipes'][number]): Child[] {
  return [r.steps.length > 1 ? el('ol', '', ...r.steps.map((s) => el('li', '', s))) : el('p', '', r.steps[0]), !!r.code && code(r.code, 'the exact change'), links(r.docs)];
}
const fold = (title: string, ...children: Child[]) => el('details', '', el('summary', '', title), ...children);

/** Words for everyone first. The exact change and the technical words are folded away. */
function advice(a: Advice, problem: boolean): HTMLElement {
  return el(
    'section',
    'advice',
    el('h3', '', a.title),
    el('p', '', a.why),
    el('h4', '', 'What to do'),
    el('p', '', el('strong', '', a.who)),
    a.steps.length > 1 ? el('ol', '', ...a.steps.map((s) => el('li', '', s))) : el('p', '', a.steps[0]),
    !!a.enter && code(a.enter, 'the address'),
    ...(a.letter ? (problem ? [el('h4', '', `Message for ${a.letter.to}`), ...letter(a.letter)] : [fold(`Message for ${a.letter.to}`, ...letter(a.letter))]) : []),
    fold(
      'The exact change',
      ...a.recipes.flatMap((r) => [r.title !== 'What to change' && el('h5', '', r.title), ...recipe(r)]),
      a.perSdk.length > 0 && el('h5', '', 'For the developer: choose what the server is built with'),
      ...a.perSdk.map((r) => fold(r.title, ...recipe(r))),
    ),
    fold(
      'What the check saw',
      el('p', 'saw', a.saw),
      !!a.reason && el('p', 'saw', a.reason),
      a.inferred && el('p', 'saw', "This comes from other people's reports, not from the app's documentation."),
      links(a.links),
    ),
  );
}

const MARK: Record<StepView['status'], string> = { pass: 'Works', fail: 'Problem', warn: 'Could be better', skip: 'Not needed', stop: 'Not tested', need: 'Needs a client ID' };

function stepRow(s: StepView): HTMLElement {
  const mark = s.status === 'skip' && s.summary !== 'No sign-in required.' ? 'Not tested' : MARK[s.status];
  return el(
    'li',
    s.status,
    el('details', '', el('summary', '', el('span', 'name', s.label), ' ', el('span', 'mark', mark)), el('p', '', s.plain), el('pre', '', [s.summary, ...s.evidence].join('\n'))),
  );
}

/** The step list, redrawn row by row as answers come in. */
function stepList(steps: { id: string; label: string }[]) {
  const todo = (s: { label: string }) => el('li', 'todo', el('span', 'name', s.label), ' ', el('span', 'mark'));
  const list = el('ol', '', ...steps.map(todo));
  const markNow = () => {
    const next = list.querySelector('.todo');
    next?.classList.add('now');
    if (next) next.querySelector('.mark')!.textContent = 'Checking';
    return next?.querySelector('.name')!.textContent;
  };
  return {
    section: el('section', 'steps', el('h2', '', 'Step by step'), list),
    markNow,
    set(s: StepView) {
      const at = steps.findIndex((x) => x.id === s.id);
      // A step can come again, when sign-in turns out to be needed later on. The ones after it start over.
      while (list.children.length > at) list.lastChild!.remove();
      list.append(stepRow(s), ...steps.slice(at + 1).map(todo));
      return markNow();
    },
    end() {
      for (const li of list.querySelectorAll('.todo')) {
        li.classList.remove('now');
        li.querySelector('.mark')!.textContent = 'Not tested';
      }
    },
  };
}

/** Show the answer above the steps, and move focus to it. */
function show(section: HTMLElement): void {
  result.prepend(section);
  progress.textContent = '';
  const heading = section.querySelector('h2')!;
  heading.tabIndex = -1;
  heading.focus();
}

/** What the result says about the message the visitor chose. */
function compared(r: Result): Child[] {
  if (!chosen) return [];
  const saw = `You saw "${chosen.querySelector('h2')!.textContent}". `;
  const causes = [...chosen.querySelectorAll<HTMLElement>('[data-finds]')];
  const fits = causes.some((li) => r.causes.some((c) => li.dataset.finds!.split(' ').includes(c)));
  if (r.verdict === 'needs-client-id' && fits) return [el('p', '', `${saw}That is what it means here.`)];
  if (r.problem) return [el('p', '', `${saw}${fits ? 'This is one of its known causes.' : 'This is not one of its usual causes, but it does stop the connection.'} Check again when it is fixed, because there can be a second problem.`)];
  if (fits) return [el('p', '', `${saw}One of its known causes is below, under "Works, but worth fixing".`)];
  const left = causes.filter((li) => !li.dataset.finds).map((li) => el('li', '', li.querySelector('p')!.textContent!));
  // Its name was tested, its network cannot be.
  if (r.next?.letter && causes.some((li) => li.dataset.finds!.includes('ua-blocked'))) left.unshift(el('li', '', "A firewall that blocks only the app's own network."));
  if (!left.length) return [el('p', '', `${saw}The check found none of its known causes.`)];
  return [el('p', '', `${saw}The check found none of the causes it can test for. ${left.length > 1 ? 'These are' : 'This one is'} left:`), el('ul', 'left', ...left)];
}

function verdict(r: Result): HTMLElement {
  const label = 'Copy report';
  const b = el('button', 'quiet', label) as HTMLButtonElement;
  b.type = 'button';
  const actions = el('div', 'actions', b, el('p', 'hint', 'All technical details, for a developer or a support request. Known secrets are removed, but read it before you share it.'));
  b.addEventListener('click', async () => {
    if ((await copy(r.markdown, b, label)) || actions.nextElementSibling?.matches('.report')) return;
    const box = el('textarea', 'report') as HTMLTextAreaElement;
    box.value = r.markdown;
    box.readOnly = true;
    box.setAttribute('aria-label', 'Report');
    actions.after(box);
    box.select();
  });
  const { next } = r;
  return el(
    'section',
    `verdict ${r.verdict}`,
    el('h2', '', r.title),
    el('p', '', r.lead),
    ...compared(r),
    !!r.problem && advice(r.problem, true),
    r.warnings.length > 0 && el('h2', 'more', r.problem ? 'Also worth fixing' : 'Works, but worth fixing'),
    ...r.warnings.map((w) => advice(w, false)),
    !!next &&
      el(
        'section',
        'advice',
        el('h3', '', next.title),
        el('p', '', next.text),
        ...(next.letter ? (r.verdict === 'pass' ? letter(next.letter) : [fold(`If it fails after you signed in: message for ${next.letter.to}`, el('p', '', "A firewall may block the app's own network, which this page cannot test."), ...letter(next.letter))]) : []),
        !!next.command &&
          fold(
            'For a developer: test the sign-in in a terminal',
            el('p', '', `This needs Node.js 22.18 or later. It ${r.verdict === 'needs-client-id' ? 'uses the client ID you put in place of YOUR_CLIENT_ID,' : 'registers a test app at the sign-in service'} and opens the sign-in page in your browser.${r.verdict === 'needs-client-id' ? ' If there is a secret, set the environment variable MCP_CLIENT_SECRET first. Never enter a secret on this page.' : ''}`),
            code(next.command, 'the command'),
          ),
      ),
    actions,
  );
}

async function* messages(body: ReadableStream<Uint8Array>): AsyncGenerator<Message> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    const lines = (rest + decoder.decode(value, { stream: true })).split('\n');
    rest = lines.pop()!;
    for (const l of lines) yield JSON.parse(l) as Message;
  }
}

function inputError(text: string): void {
  errorText.textContent = text;
  address.toggleAttribute('aria-invalid', false);
  if (text) address.setAttribute('aria-invalid', 'true');
}

async function check(): Promise<void> {
  const res = await fetch('api/check', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: address.value, host: host.value, fromCloud: cloud.checked && host.value === 'claude' }),
  });
  if (!res.ok || !res.body) {
    inputError(((await res.json()) as { error: string }).error);
    address.focus();
    return;
  }
  let steps: ReturnType<typeof stepList> | undefined;
  for await (const m of messages(res.body)) {
    if (m.type === 'plan') {
      steps = stepList(m.steps);
      result.append(steps.section);
      progress.textContent = `Checking: ${steps.markNow()}`;
    } else if (m.type === 'step') {
      const next = steps!.set(m.step);
      if (next) progress.textContent = `Checking: ${next}`;
    } else {
      steps?.end();
      line.dataset.state = m.type === 'error' ? 'idle' : { fail: 'cut', pass: 'whole', stopped: 'partial', 'needs-client-id': 'partial' }[m.result.verdict];
      show(m.type === 'done' ? verdict(m.result) : el('section', 'verdict', el('h2', '', m.title), el('p', '', m.text), !!m.command && code(m.command, 'the command')));
      return;
    }
  }
  throw new Error('the answer ended early');
}

let busy = false;
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy) return;
  inputError('');
  if (!address.value.trim()) {
    inputError("Enter your MCP server's address.");
    address.focus();
    return;
  }
  busy = true;
  button.setAttribute('aria-disabled', 'true');
  button.textContent = 'Checking';
  result.replaceChildren();
  line.dataset.state = 'checking';
  try {
    await check();
  } catch {
    inputError('The connection to this page was lost. Reload it and try again.');
  } finally {
    if (line.dataset.state === 'checking') line.dataset.state = 'idle';
    busy = false;
    button.removeAttribute('aria-disabled');
    button.textContent = 'Check';
  }
});

function hostChanged(): void {
  byId('as').textContent = host.selectedOptions[0].text;
  byId('cloud-row').hidden = host.value !== 'claude'; // the others' networks are not known
}
host.addEventListener('change', hostChanged);
hostChanged();

// The message people start from. Its address (#could-not-reach) can be shared; the pasted text goes nowhere.
const known = [...document.querySelectorAll<HTMLElement>('.message')].map((section) => ({ section, kind: section.dataset.kind!, match: JSON.parse(section.dataset.match!) as string[] }));
const pasted = byId<HTMLTextAreaElement>('message');
let chosen: HTMLElement | undefined;

function choose(section: HTMLElement | undefined, others: HTMLElement[] = []): void {
  if (section !== chosen) {
    if (chosen) chosen.hidden = true;
    chosen = section;
    if (section) {
      section.hidden = false;
      host.value = section.dataset.host!;
      hostChanged();
    }
  }
  const also = byId('also');
  also.hidden = !others.length;
  also.replaceChildren('It also looks like: ', ...others.flatMap((o, i) => [i ? ', ' : '', messageLink(o)]));
}

function messageLink(section: HTMLElement): HTMLElement {
  const a = el('a', '', section.querySelector('h2')!.textContent!) as HTMLAnchorElement;
  a.href = `#${section.id}`;
  return a;
}

let typing: ReturnType<typeof setTimeout> | undefined;
pasted.addEventListener('input', () => {
  clearTimeout(typing);
  typing = setTimeout(() => {
    const [first, ...others] = findMatches(known, pasted.value).map((k) => k.section);
    choose(first, others);
    const unknown = !first && pasted.value.trim().length > 0;
    byId('unknown').hidden = !unknown;
    progress.textContent = first ? `Found: ${first.querySelector('h2')!.textContent}. The likely causes are below.` : unknown ? byId('unknown').textContent : '';
    history.replaceState(null, '', first ? `#${first.id}` : location.pathname + location.search);
  }, 400);
});

function fromAddress(): void {
  const section = known.find((k) => `#${k.section.id}` === location.hash)?.section;
  if (!section) return;
  pasted.value = section.querySelector('h2')!.textContent!;
  byId('unknown').hidden = true;
  byId<HTMLDetailsElement>('list').open = false;
  choose(section);
  section.querySelector('h2')!.focus();
}
addEventListener('hashchange', fromAddress);
// A link to the message that is already open changes no address.
byId('list').addEventListener('click', (e) => {
  if ((e.target as Element).closest('a')?.hash === location.hash) fromAddress();
});
fromAddress();
