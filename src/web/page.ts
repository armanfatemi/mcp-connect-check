// The page itself. No inline script or style: the content security policy forbids both.
import { ERRORS, type KnownError, type LikelyCause } from '../errors.ts';
import { anchor, issueUrl } from '../explain.ts';
import { HOSTS } from '../hosts.ts';
import { PLAIN_CAUSES, PLAIN_MESSAGES } from './messages.ts';

/** Two wire ends that do not meet. */
export const ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#0d5c63"/><path d="M4 16h8l3-5M28 16h-8l-3 5" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
/** Names and addresses are different for everyone. */
const heading = (e: KnownError) => esc(e.heading.replace(/\[\w+\]/g, '…'));
const link = (url: string, text = url.replace(/^https:\/\//, '')) => `<a href="${esc(url)}" target="_blank" rel="noreferrer">${esc(text)}</a>`;

function cause(c: LikelyCause): string {
  const { text, finds } = PLAIN_CAUSES[c.short];
  const n = c.confirmed.length;
  return `<li data-finds="${finds.join(' ')}"><p>${esc(text)}</p>
<details><summary>${n ? `Confirmed in ${n} ${n === 1 ? 'report' : 'reports'}` : 'Possible, but not confirmed'}${finds.length ? '' : '. This page cannot test for it'}</summary><p class="saw">${esc(c.text)}${c.basis ? ` Listed because: ${esc(c.basis)}.` : ''}</p>${n ? `<ul class="links">${c.confirmed.map((r) => `<li>${link(issueUrl(r))}</li>`).join('')}</ul>` : ''}</details></li>`;
}

/** One known message with its likely causes. All are in the page, and its script shows the one that fits. */
function message(e: KnownError): string {
  const { means, host = 'claude' } = PLAIN_MESSAGES[e.id];
  const shown = e.causes.length > 4 ? 3 : e.causes.length;
  const rest = e.causes.slice(shown);
  return `<section class="message" id="${e.id}" data-kind="${e.kind}" data-host="${host}" data-match="${esc(JSON.stringify(e.match))}" hidden>
<h2 tabindex="-1">${heading(e)}</h2>
<p>${esc(means)}</p>
<h3>${e.causes.some((c) => c.confirmed.length) ? 'What was behind it for others' : 'What may be behind it'}</h3>
<ol>${e.causes.slice(0, shown).map(cause).join('')}</ol>
${rest.length ? `<details class="rest"><summary>${rest.length} less common causes</summary><ol start="${shown + 1}">${rest.map(cause).join('')}</ol></details>` : ''}
<p class="hint">${link(`https://github.com/armanfatemi/mcp-connect-check/blob/main/docs/errors.md#${anchor(e.heading)}`, 'All details and sources')}</p>
<p class="on"><strong>${e.causes.some((c) => PLAIN_CAUSES[c.short].finds.length) ? 'To find out if it is one of these, check' : 'To see if anything else is wrong, check'} your server's address below.</strong></p>
</section>`;
}

function list(title: string, id: string, entries: KnownError[]): string {
  return `<p id="${id}"><strong>${title}</strong></p><ul aria-labelledby="${id}">${entries.map((e) => `<li><a href="#${e.id}">${heading(e)}</a></li>`).join('')}</ul>`;
}
const messages = ERRORS.filter((e) => e.kind === 'message');
const other = (e: KnownError) => !!PLAIN_MESSAGES[e.id].host;

/** On a page for others: who runs it, for visitors and for owners of the servers it connects to. */
export function hostedPage(contact?: string): string {
  const reach = contact ? ` Questions, or a complaint about its requests: ${link(contact, contact.replace(/^(https:\/\/|mailto:)/, ''))}.` : '';
  return PAGE.replace('<p id="run-by" hidden></p>', () => `<p id="run-by">The company whose computers this page runs on may log your visit, with your IP address.${reach}</p>`);
}

export const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Why won't my MCP server connect?</title>
<meta name="description" content="Paste an error message or your MCP server's address, and see why Claude, ChatGPT or another app cannot connect to it, and how to fix it.">
<link rel="icon" href="icon.svg">
<link rel="stylesheet" href="style.css">
<script type="module" src="client.js"></script>
</head>
<body>
<main>
<h1>Why won't it connect?</h1>
<p class="intro">Paste your MCP server's address. This page connects to it the way <span id="as">Claude</span> does, finds the first thing that goes wrong, and shows how to fix it.</p>

<div class="start">
  <label for="message">What does the app say?</label>
  <textarea id="message" rows="1" maxlength="4000" autocomplete="off" spellcheck="false" aria-describedby="message-hint" placeholder="Couldn't reach the MCP server"></textarea>
  <p id="message-hint" class="hint">Optional. Paste the error message to see what usually causes it. It stays in your browser.</p>
  <p id="unknown" class="hint" hidden>This message is not in our list. You don't need it: enter your server's address and check.</p>
  <p id="also" class="hint" hidden></p>
  <details id="list">
    <summary>Choose a message from a list</summary>
    ${list('Claude', 'list-claude', messages.filter((e) => !other(e)))}
    ${list('Other apps', 'list-other', messages.filter(other))}
    ${list('No message, but you notice this', 'list-none', ERRORS.filter((e) => e.kind === 'symptom'))}
  </details>
</div>
${ERRORS.map(message).join('\n')}

<form id="form" method="post" novalidate>
  <div class="line" id="line" data-state="idle">
    <div class="end">
      <label for="host">App</label>
      <select id="host" name="host">${Object.values(HOSTS)
        .map((h) => `<option value="${h.id}">${h.short}</option>`)
        .join('')}</select>
    </div>
    <div class="wire" aria-hidden="true"><i></i><i></i></div>
    <div class="end server">
      <label for="url">Your MCP server's address</label>
      <input id="url" name="url" type="text" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="2000" aria-describedby="hint error" placeholder="https://your-site.com/mcp">
    </div>
  </div>
  <p id="error" class="error" role="alert"></p>
  <p id="hint" class="hint">Use the same address you gave the app, character for character.</p>
  <div class="cloud" id="cloud-row">
    <input id="cloud" name="cloud" type="checkbox" aria-describedby="cloud-note">
    <label for="cloud">Also test from Google's cloud, where Claude connects from</label>
    <p id="cloud-note" class="hint">This sends the name of your server, but not the whole address, to globalping.io, a public testing service. It can take a minute longer.</p>
  </div>
  <button id="check" type="submit">Check</button>
</form>
<noscript><p>This page needs JavaScript. You can run the same check in a terminal: <code>npx mcp-connect-check https://your-site.com/mcp</code></p></noscript>

<p id="progress" class="unseen" role="status"></p>
<div id="result"></div>

<footer>
  <h2>What this page does with your server</h2>
  <p>It sends the first few requests the app would send, and reads the answers. It never signs in, never adds anything to your server, and never uses its tools. It does not keep the addresses it checks.</p>
  <p>It does not connect from the same place as the app. So if a firewall blocks only the app's own network, this page cannot see it.</p>
  <p id="run-by" hidden></p>
  <p><a href="https://github.com/armanfatemi/mcp-connect-check" rel="noreferrer">Source code and command-line version</a></p>
</footer>
</main>
</body>
</html>
`;
