// The page itself. No inline script or style: the content security policy forbids both.
import { HOSTS } from '../hosts.ts';

/** Two wire ends that do not meet. */
export const ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#0d5c63"/><path d="M4 16h8l3-5M28 16h-8l-3 5" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Why won't my MCP server connect?</title>
<meta name="description" content="Paste your MCP server's address and see why Claude, ChatGPT or another app cannot connect to it, and how to fix it.">
<link rel="icon" href="icon.svg">
<link rel="stylesheet" href="style.css">
<script type="module" src="client.js"></script>
</head>
<body>
<main>
<h1>Why won't it connect?</h1>
<p class="intro">Paste your MCP server's address. This page connects to it the way <span id="as">Claude</span> does, finds the first thing that goes wrong, and shows how to fix it.</p>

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
    <p id="cloud-note" class="hint">This sends your server's hostname to globalping.io, a public testing network. It can take a minute longer.</p>
  </div>
  <button id="check" type="submit">Check</button>
</form>
<noscript><p>This page needs JavaScript. You can run the same check in a terminal: <code>npx mcp-connect-check https://your-site.com/mcp</code></p></noscript>

<p id="progress" class="unseen" role="status"></p>
<div id="result"></div>

<footer>
  <h2>What this page does with your server</h2>
  <p>It sends the first few requests the app would send, and reads the answers. It never signs in, never registers an app with your server, and never runs a tool. It does not keep the addresses it checks.</p>
  <p>It cannot test from the app's own network addresses, so a firewall that blocks those can stay hidden.</p>
  <p><a href="https://github.com/armanfatemi/mcp-connect-check" rel="noreferrer">Source code and command-line version</a></p>
</footer>
</main>
</body>
</html>
`;
