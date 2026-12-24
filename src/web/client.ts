// The page's own script. It builds every element itself and puts what the
// server said in as text, never as HTML.
import type { Advice, Message, Result, StepView } from './view.ts';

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
  setTimeout(() => (b.textContent = label), 2000);
  return true;
}

function code(text: string): HTMLElement {
  const pre = el('pre', '', text);
  const b = el('button', '', 'Copy') as HTMLButtonElement;
  b.type = 'button';
  b.addEventListener('click', async () => {
    if (!(await copy(text, b, 'Copy'))) getSelection()?.selectAllChildren(pre);
  });
  return el('div', 'code', pre, b);
}

function recipe(r: Advice['recipes'][number]): Child[] {
  return [r.steps.length > 1 ? el('ol', '', ...r.steps.map((s) => el('li', '', s))) : el('p', '', r.steps[0]), !!r.code && code(r.code), links(r.docs)];
}

function advice(a: Advice, how = 'How to fix it'): HTMLElement {
  return el(
    'section',
    'advice',
    el('h3', '', a.title),
    !!a.why && el('p', '', a.why),
    a.inferred && el('p', 'saw', "This comes from other people's reports, not from the app's documentation."),
    el('h4', '', how),
    ...a.recipes.flatMap((r) => [r.title !== 'What to change' && el('h5', '', r.title), ...recipe(r)]),
    a.perSdk.length > 0 && el('h5', '', 'If you built the server yourself, choose what you used'),
    ...a.perSdk.map((r) => el('details', '', el('summary', '', r.title), ...recipe(r))),
    el('details', '', el('summary', '', 'What the check saw'), el('p', 'saw', a.saw), links(a.links)),
  );
}

const MARK: Record<StepView['status'], string> = { pass: 'Works', fail: 'Problem', warn: 'Could be better', skip: 'Not needed', stop: 'Not tested', need: 'Needs a client ID' };

function stepRow(s: StepView): HTMLElement {
  const mark = s.status === 'skip' && s.summary !== 'No sign-in required.' ? 'Not tested' : MARK[s.status];
  return el(
    'li',
    s.status,
    el('details', '', el('summary', '', el('span', 'name', s.label), el('span', 'mark', mark)), el('p', '', s.summary), s.evidence.length > 0 && el('pre', '', s.evidence.join('\n'))),
  );
}

/** The step list, redrawn row by row as answers come in. */
function stepList(steps: { id: string; label: string }[]) {
  const todo = (s: { label: string }) => el('li', 'todo', el('span', 'name', s.label), el('span', 'mark'));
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

function verdict(r: Result): HTMLElement {
  const label = 'Copy report';
  const b = el('button', 'quiet', label) as HTMLButtonElement;
  b.type = 'button';
  const actions = el('div', 'actions', b, el('p', 'hint', 'For a support request or a colleague. Known secrets are removed, but read it before you share it.'));
  b.addEventListener('click', async () => {
    if ((await copy(r.markdown, b, label)) || actions.nextElementSibling?.matches('.report')) return;
    const box = el('textarea', 'report') as HTMLTextAreaElement;
    box.value = r.markdown;
    box.readOnly = true;
    box.setAttribute('aria-label', 'Report');
    actions.after(box);
    box.select();
  });
  return el(
    'section',
    `verdict ${r.verdict}`,
    el('h2', '', r.title),
    el('p', '', r.lead),
    !!r.problem && advice(r.problem, r.verdict === 'needs-client-id' ? 'What to do' : undefined),
    !!r.next && el('div', 'advice', el('h3', '', r.verdict === 'needs-client-id' ? 'Then test it' : 'Test the rest'), el('p', '', r.next.text), code(r.next.command)),
    r.warnings.length > 0 && el('h2', 'more', r.problem ? 'Also worth fixing' : 'Works, but worth fixing'),
    ...r.warnings.map((w) => advice(w)),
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
      show(m.type === 'done' ? verdict(m.result) : el('section', 'verdict', el('h2', '', m.title), el('p', '', m.text), !!m.command && code(m.command)));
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
