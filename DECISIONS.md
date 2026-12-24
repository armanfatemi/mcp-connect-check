# Decisions

Every call made during the build, newest last. The owner opted out of
step-by-step questions, so these were made without asking.

1. **Folder.** The handoff named a top-level `mcp-connect-check` folder.
   The owner asked mid-run for a subfolder of `brainstorm/` instead, because
   two more projects will run there. Built in
   `brainstorm/mcp-connect-check`, with its own
   local git repository.
2. **No signed-in GitHub access.** `gh` is signed in as the owner. The rules
   forbid using the owner's tokens, so source issues were read with
   unauthenticated `curl` against the public GitHub REST API (60 requests an
   hour), not `gh`.
3. **Go past the stop gate.** CanMCP is the closest existing tool, but it has
   one day of commits, 0 stars, and its README excludes the checks the
   evidence points to (host user agents/WAF, refresh, redirect allowlists,
   legacy SSE, recording). See `FINDINGS.md`.
4. **Firewall check sources.** claude-ai-mcp#1320 (cause confirmed by the
   reporter: AWS WAF blocking `Claude-User`) is the primary source. #1244 is
   secondary, because its reporter later said the UA rule was not their cause.
5. **Fixture sources.** One per required failure:
   firewall UA → claude-ai-mcp#1320; issuer mismatch → openai/codex#40885 and
   #38944; no refresh token → claude-code#65036 and claude-ai-mcp#1237;
   redirect host not allowlisted → claude-code#91846; `initialize` then
   `tools/list` fails → claude-ai-mcp#1214; dynamic registration missing →
   claude-ai-mcp#1212 and #705; wrong transport → claude-ai-mcp#981;
   capability advertised but not honoured → tableau/tableau-mcp#1326.
6. **Protocol era.** The 2026-07-28 spec drops `initialize` (stateless,
   `server/discover`). Every host in the evidence still sends a legacy
   `initialize` with `2025-11-25` (claude-ai-mcp#1214). Check mode speaks
   legacy by default, as the hosts do, and reports a modern-only server as
   a failure for legacy hosts.
   *Partly superseded by 27: Codex sends `2025-06-18`, and Claude Code asks
   for 2026-07-28 first from v2.1.323. Superseded by 32 for how the check
   opens the connection.*
7. **Technology.** TypeScript on Node, run directly with Node's type
   stripping during development, compiled with `tsc` for the package. No
   runtime dependencies in check mode. Tests with `node:test`.
8. **Fixtures share code with record mode.** One configurable server with
   fault switches serves as both the fixture set and the record-mode probe,
   so the probe is exercised by every test.
9. **Auto-consent only.** Check mode continues past `authorize` only when the
   server redirects straight back with a code (test servers). On a real
   sign-in page it stops and says the rest needs a human account. This keeps
   "no real account" true.
10. **Registration side effect.** The `redirect` step performs a real dynamic
    client registration on the user's own server, as the host would. This is
    disclosed in the output; `--no-register` skips it (and, per decision 17,
    the authorization request too).
11. **A `claude-code` profile was added** beyond the five hosts named in the
    handoff. The loopback-redirect evidence (claude-code#91846) is about
    Claude Code, and Claude's docs say a connector's authorization server
    must accept both the claude.ai callback and Claude Code's loopback
    redirect. Same user, same tool; one more data row.
12. **Host facts come from host docs first.** A research agent read each
    host's public docs; I re-checked every quote against the downloaded
    pages before using it. Undocumented values (Claude's user agents and
    CIMD URL, clientInfo strings) are marked inferred in `src/hosts.ts` with
    the issue they came from. Placeholder clientInfo values for ChatGPT,
    Cursor, VS Code and Codex are marked as placeholders.
13. **Redirect checks for CIMD hosts happen at the authorization endpoint**,
    since no registration call is made. The `redirect` step sends the
    authorization request and reports a redirect rejection there, so the
    failure is named `redirect`, not `authorize`.
14. **Record-mode clients.** The official client SDK `@modelcontextprotocol/client`
    2.5.0 (dev dependency) and MCP Inspector 2.18.0 (installed in a scratch
    folder, not a dependency: it is large and only needed to re-record). The
    Inspector v1 CLI package is deprecated, so it was not used.
15. **No real browser during capture.** The Inspector opens the sign-in page
    with the `open` command. `scripts/capture.ts` puts a stand-in `open` on
    PATH that follows the probe's auto-consent redirect with curl and refuses
    any non-loopback URL.
16. **Citations.** Every step has at least one confirmed issue thread
    (`STEP_SOURCES`, enforced by `test/sources.test.ts`). A failure cites
    only threads that match that exact failure. I tried auto-filling the
    step's threads into every failure and reverted it, because it would cite
    an IPv6 issue under a TLS failure.
17. **`--no-register` means discovery only**: no registration and no
    authorization request. Public servers were tested only this way.
18. **Public servers tested (read-only, 2026-12-09):** mcp.deepwiki.com
    (clean, full authless pass), mcp.notion.com, mcp.linear.app and
    gitlab.com/api/v4/mcp (clean up to registration), and mcp.facebook.com/ads
    as Codex. Meta now publishes a consistent issuer, so the mismatch from
    codex#38944 appears fixed; the tool passes it, which is correct.
19. **Left out on purpose:** a check that the client echoes `Mcp-Session-Id`
    (claude-ai-mcp#975), which rests on a single report; deep checks for
    legacy SSE servers (the tool stops and says so); IP-based blocks, which
    cannot be tested from outside the host's network.
20. **`"private": true` in package.json** so that nothing can be published by
    accident. Removing it is the owner's call, along with the name.
21. **Independent review, then fixes.** A reviewer agent read the engine
    cold and found ten problems; I confirmed the two most serious myself
    (Microsoft Entra's v2 discovery document has no
    `code_challenge_methods_supported`; a root URL failed the resource check
    because Node adds a trailing slash). Changes, each with a fixture:
    - `resource` is matched against the URL exactly as typed. Claude keeps
      the exact rule it documents; other hosts get a warning for a trailing
      slash or a same-origin shorter path, which the official SDK accepts.
    - A missing `code_challenge_methods_supported` fails only for ChatGPT,
      which documents refusing it; elsewhere it is a warning. Listing
      methods without S256 still fails everywhere.
    - A broken `resource_metadata` pointer fails instead of silently
      falling back to well-known paths, as the SDK does not fall back.
    - A 403 on discovery documents that goes away with a neutral user agent
      is reported as a firewall on the authorization server.
    - JSON-RPC errors on `initialize` are read whatever the HTTP status.
    - A response whose headers arrive but whose body is held is reported as
      such (proxy buffering), not as "no response". Requests stop reading
      once the JSON-RPC answer arrives, so servers that keep SSE open no
      longer cost 30 seconds.
    - Identity-provider HTML error pages about the redirect URI are read
      (tags stripped) and named as `redirect` failures.
    - Registration errors that are not about the redirect are named
      `register`, with a registration fix.
    - Same-host 307/308 redirects are a warning and the check follows them;
      plain http to loopback is allowed for local hosts; the IPv4-only rule
      applies to Claude only; DNS lookups time out.
    - `resources/templates/list` answering -32601 is a warning, since no host
      is known to fail on it.
22. **Name and repository (owner's call, 2026-12-09).** The owner first
    chose `mcp-preflight`, but that npm name belongs to an unrelated MCP
    scanner, so `npx mcp-preflight` would run someone else's code. The name
    stays `mcp-connect-check` (free on npm and GitHub). Published as a public
    GitHub repository under the owner's account, overriding the handoff's
    local-only rule at the owner's request. `"private": true` stays in
    package.json until the owner publishes to npm. CI runs typecheck and tests on Node 24; `main` takes
    changes through pull requests with CI passing (owner may bypass).
23. **After v1 (2026-12-23): sign-in, relay, cloud check, reports, CI.** Chosen
    from recent claude-ai-mcp threads, where most reporters cannot tell which
    side stopped. Calls made on the way:
    - Sign-in for hosted hosts uses a separate `localhost` client, because the
      host's own callback cannot be received here. The host's redirect URI is
      still tested first. Pasting the callback address is the fallback.
    - `offline_access` is requested when the authorization server lists it, as
      Claude was seen doing in claude-ai-mcp#1343 and #1424.
    - The relay records by allowlist, so an unknown field is dropped, not leaked.
    - The cloud check is opt-in because it sends the hostname to a third party.
      It covers Claude only; other hosts' networks are not known.
    - No hosted web UI yet. The HTML report is the first step.
    - The CLI now checks the URL as typed. It used to add a slash to a bare
      origin, which undid that part of decision 21.
24. **`fix`: a guided loop (2026-12-23).** The check already named the problem;
    turning that into a change for one's own setup was left to the reader.
    - Recipes are chosen by a cause code and a detected stack. With no specific
      recipe, the check's own advice is shown, never a guess.
    - SDK and nginx recipes are run against the real thing by
      `scripts/verify-recipes.ts`. Cloudflare, AWS, Vercel and sign-in server
      recipes were checked against their documentation only.
    - The tool never edits files. An agent does, only when chosen, with its own
      permission prompts. Text from the server goes into its prompt cut short
      and marked as data.
    - An issuer that differs only by a trailing slash is now a warning. Both
      official SDKs accept it, and Python servers often produce it.
    - Running the recipes also showed that `fetch` can fail on a 421, which hid
      the host-check failure. `request()` now falls back to `node:http`.
25. **Bot-check pages, and `--from-cloud` when nothing answers here
    (2026-12-23).** Both gaps showed up when checking servers from open
    claude-ai-mcp threads.
    - A CAPTCHA page can come with HTTP 200 (LiteSpeed, claude-ai-mcp#1442),
      and was reported as proxy buffering. Bot checks are now recognised by
      the headers Cloudflare and AWS document, LiteSpeed's form, or the page
      title. A title alone is matched narrowly, to avoid naming a normal page.
    - The LiteSpeed recipe comes from its documentation and was not run.
      (Later run, found wrong and replaced: decision 30.)
    - `--from-cloud` was skipped when `reach` failed, which is when it helps
      most. The result is now part of the `reach` finding, not a second
      failure, so there is still one failing step per run. `/` is tried from
      here too, so a stuck MCP app is not called a blocked address.
26. **False failures found on real servers (2026-12-23).** The check ran
    read-only (`--no-register`) against 161 public servers: well-known vendors
    and a random sample of the MCP registry. In the first 155, 35 failed. 16 of
    those failures were wrong (two of these servers still fail, at a later
    step) and 3 more gave a wrong reason. Each fix has a fixture.
    - **`resource` that differs by a trailing slash or a shorter path is now a
      warning for Claude too**, reversing part of decision 21. Claude documents
      an exact match, but 12 vendor servers differed in just these ways. Claude's
      own directory lists at least 4 of them at a URL longer than their
      `resource`. For the trailing slash the evidence is weaker: the official
      SDKs accept it, and the directory lists such servers with the slash. In
      claude-ai-mcp#1407, Claude got as far as an authorization code with a
      shorter-path server; its token step then failed, cause not confirmed. Whether claude.ai
      treats custom connectors more strictly than directory ones is not known,
      so the finding quotes the rule and says what was seen. Another origin or
      a different path still fails.
    - Sign-in then asks for the `resource` the metadata names, as the official
      TypeScript SDK does. Claude is the exception: it documents sending its
      canonical form of the connector URL, without a trailing slash. Before,
      every host sent the URL as typed.
    - **No resource metadata is a warning when the MCP origin has authorization
      server metadata.** Claude's docs and both official SDKs fall back to it.
      A `resource_metadata` pointer that is broken still fails.
    - **Sign-in may start at `tools/list`.** Some servers leave `initialize`
      open. A 401 there now leads into the sign-in steps, as Claude documents
      that a 401 starts sign-in.
    - A JSON error that is not JSON-RPC (hosting platforms, gateways) was
      reported as "JSON-RPC error: undefined". It is now read as the HTTP
      status it came with.
    - A web page answering with 200 was blamed on proxy buffering. It is now
      named, and a 404 says to check the path first.
    - For Claude, a URL ending in `/sse` whose GET asks for sign-in is a
      legacy SSE server and stops there, like one without sign-in.
    - Any failure of `resources/templates/list` is a warning, not only -32601,
      for the reason in decision 21.
    - Servers with no way to register (8 of the vendors) still fail, because a
      custom connector cannot connect without a client ID typed in by hand. The
      text now says that this may be intended.
27. **`web`: the check as a page (2026-12-23).** For site owners who never
    open a terminal. Replaces "no hosted web UI yet" in decision 23; hosting it
    is still a separate decision.
    - The check follows URLs that the tested server names, so the guard sits in
      `request()`, which every request to that server goes through. It is set
      once per worker, so a new step cannot forget it. The DNS answer is checked
      in the socket's own lookup, so a second answer (DNS rebinding) is never
      used. `fetch` cannot do this without a dependency, so guarded requests
      use `node:http`. Without a guard, as in the CLI, `fetch` is still used.
    - A name is refused if any of its addresses is not public. This machine's
      own addresses are refused too, public ones included, because services
      closed to the internet can still answer the machine itself.
    - One worker thread per check. A server can send text that keeps a regular
      expression busy for minutes; a worker can be ended, and the page keeps
      answering. A test does this with a worker that never returns.
    - Discovery only (`noRegister`). A page for strangers should not create
      clients on sign-in servers.
    - With `--public-url` only ports 80, 443, 8080 and 8443 are checked, so the
      page is not a port scanner. `--allow-local` is refused there.
    - The page cannot see which SDK a server uses, so it lists the fix for each.
    - The script is a TypeScript file that `tsc` compiles with the rest, and the
      HTML and CSS are strings, so the package needs no other build step.
28. **Host facts compared again with docs and source (2026-12-23).** The check
    found no problem in several confirmed cases, and some host values were out
    of date. Each point was checked against the host's docs, its source code or
    the issue itself.
    - **Port 443 (Claude).** Now documented ("on port 443", connectors/custom/
      add-unlisted). A collaborator says the same about authorization servers
      in claude-ai-mcp#1155. The rule covers the MCP URL, the metadata pointer,
      the issuer, the token endpoint, and the registration endpoint when Claude
      would use it. The sign-in page is opened by the browser and is left out.
      `--allow-local` turns the rule off.
    - **Scopes (Claude).** With none named, Claude was seen asking for the
      whole list of the authorization server (#1399, #1084; both reporters
      found and fixed the cause). The official Python SDK does the same, in the
      same order, so an empty list in the resource metadata counts as named.
      This is a warning, because many servers grant the whole list. A refusal
      seen at the authorization endpoint is a failure.
    - **Codex's origin rule** is copied from `issuer_binding.rs` at v0.180.0,
      with its two providers let through by name. The list has changed before.
    - **Callbacks.** ChatGPT and Codex add an ID to the callback and to the
      client document's address, unless the server supports RFC 9207. Codex's ID
      is a hash of the URL, tested with the value from its own tests. How
      ChatGPT makes its ID is not documented, so the check uses a made-up one,
      which chatgpt.com serves a client document for. A server that allows only
      its own exact ChatGPT address is then refused here; the finding says so.
    - **Timeouts.** Claude gives a refresh 30 s, so this check does too. Codex's
      values (30 s, refresh 45 s) are from its source. Its docs and source
      disagree on the MCP start-up timeout (10 s and 30 s), which is not used.
    - **Client documents.** ChatGPT also accepts `private_key_jwt`, so a server
      listing only that no longer falls back to registration. The check cannot
      sign as ChatGPT and stops at the token step. VS Code does not look for
      `none`, by its docs and source.
    - **`python-httpx` also POSTs to the MCP endpoint** (#1385, and logs in
      #1421 and #1458), so the firewall step tests that too.
    - **Quick tunnels** (`trycloudflare.com`) are a warning for Claude. #1231
      was fixed by moving to an own domain, and #1214 has more reports, but some
      of its reporters are not on a tunnel and the reason is not known.
    - **`--from-cloud` stays Claude only.** ChatGPT publishes 400 ranges. A
      sample was mostly Microsoft, with Amazon and several carriers, so no one
      cloud stands in for them.
    - Not done here: a server that speaks only 2026-07-28 still fails for
      Claude Code, although Claude Code can use it. That needs the
      `server/discover` probe. *(Done in 32.)*
    - Run read-only against 26 public vendor servers as Claude, ChatGPT and
      Codex. Claude's results did not change. One new failure: Codex with
      api.ahrefs.com, which codex#52997 reports for that same server.
29. **`explain`: from an error message to its causes (2026-12-23).** People
    arrive with a message, not a diagnosis, and search for its words.
    - `src/errors.ts` holds the content. The CLI, `docs/errors.md` and the
      README table are made from it, and a test fails when they differ.
    - A cause counts as confirmed only where the reporter found it or a
      maintainer named it from a trace. Causes are sorted by that count, and
      the output says it can be any of them. A cause without such a thread is
      last and says why it is listed.
    - The threads were read with `gh`, read-only, as asked for this task. That
      changes decision 2. About 1,500 issues that mention one of the messages
      were downloaded, and the threads with a confirmed cause were read.
    - Three messages have no confirmed cause: "couldn't complete the
      connection", "had a problem" and Bad Gateway. They are listed because
      people see them, and the text says so.
    - "Couldn't check the server" was left out: its best report ruled out the
      suspected cause. "Unexpected error while invoking tool" was left out
      because it comes after connecting, which this tool does not test.
    - An unknown message exits with 1, so a script can tell.
    - The README was cut to what a person with a broken connector needs. The
      rest moved to `docs/reference.md`.
30. **WordPress recipes, and a new LiteSpeed one (2026-12-23).** WordPress
    keeps coming up in claude-ai-mcp issues. The failures were reproduced in
    Docker with WordPress 7.2, the official MCP Adapter 0.7.4, Agent Connector
    1.34.0, Royal MCP 2.0.8, Easy MCP AI 2.8.0 and Novamira 2.0.5.
    - WordPress is detected by its `Link: rel="https://api.w.org/"` header, a
      `/wp-json/` or `rest_route` address, or `wp-config.php` / `wp-content` in
      the current folder. The header alone is not enough: Apache's error pages
      lack it and Royal MCP replaces it.
    - `scripts/verify-wordpress.ts` runs each recipe: fail before, then a full
      sign-in and tool list after. The cases are a lost `Authorization` header
      (Apache with PHP-FPM), dotfile rules that block `/.well-known/` (Apache,
      nginx), plain permalinks, a REST API closed to visitors, and the adapter
      without OAuth. A path no plugin serves is only checked for its advice.
    - The REST API exemption compares WordPress's parsed route, not the
      address. Matching the address would let `?x=/mcp/` open the whole API.
    - **The LiteSpeed rewrite rule was wrong.** `[E=verifycaptcha:off]` did
      nothing against a server-wide CAPTCHA, on OpenLiteSpeed 1.9.6 and on
      LiteSpeed Enterprise 6.3.7 (trial). On OpenLiteSpeed the bare rule even
      brought a CAPTCHA up. Trusted addresses in the server's Allowed List work
      on both. This was tested by hand, with the test client's own address.
      LiteSpeed lets curl through, so a test with curl proves nothing.
    - From documentation or source only: entering a request header in Claude,
      what Site Health reports, the LiteSpeed WebAdmin menu names, turning its
      CAPTCHA off for one site on Enterprise, and `rest_cannot_access`.
    - Left out: Solid Security's REST setting (covers only `wp/v2`), page
      caches (they skip POST and `/wp-json/`; read in the source, not run),
      installs in a subfolder (Royal MCP and Novamira pass discovery there),
      and Agent Connector's `resource` without a path (a warning since 26).
    - `fix` now shows warnings when sign-in was tried and not completed. With a
      closed REST API, the missing challenge is the only sign of the cause.
31. **The page for strangers (2026-12-24).** A security review of `web` found
    no way around the guard, but gaps for a page that anyone can open. These
    are the answers. `docs/hosting.md` lists what remains. It is still not
    hosted anywhere.
    - **DNS.** With `--public-url`, names are asked with Node's own DNS client
      and a limit of 3 seconds. The system's resolver uses 4 threads for the
      whole process, so a few slow names stopped every check. The answer is
      still checked in the socket's own lookup.
    - **The local page keeps the system's resolver.** It knows the hosts file
      and a VPN's names, and the only person a slow name can hold up is the one
      who typed it. The CLI keeps it too.
    - **Own network.** Every address in the subnet of an own interface is
      refused, except for a /0, which would be the whole internet. This also
      refuses real servers of other customers in a shared /20. That is accepted:
      the page cannot tell them from machines that trust it. With a /32 only
      the machine itself is known.
    - **Private and missing names look the same** on a public page, also in
      metadata, and also in time: every failed lookup takes the full 3 seconds.
      The text names all the possible reasons. The local page still says that an
      address is private.
    - **Limits per destination** count requests, by hostname and by address.
      The hostname alone fails with a wildcard record, and the address alone is
      shared by many sites behind a CDN, so it gets three times as many. The
      worker asks the page before each connection, so redirects and metadata
      count as well. At the limit the check ends with a message, not with a
      failed step, because it says nothing about the server. The registrable
      domain would need a list that changes, and so a dependency.
    - **IPv6 /48** has its own limit, four times that of a visitor. Mobile
      networks can have many customers in one.
    - **The Google Cloud test** has a limit per hour. Past it, the step is
      skipped and the rest still runs.
    - The local page has no limit per destination or for the cloud test: its
      visitor is its owner.
    - The test that searched the source for `fetch(` is gone. Now a full check
      runs against a name that only the guard can resolve, and a server points
      each kind of URL at a private address, where no connection may arrive.
      Each kind is first tried with the address allowed, to show that the test
      would notice.
32. **Open the connection as the host does (2026-12-24).** Hosts now ask for
    2026-07-28 with `server/discover` before they send `initialize`. The check
    sent only `initialize`, so it failed servers Claude Code can use, and passed
    servers it cannot.
    - `opens` in `src/hosts.ts` says for each host what it sends first and what
      it does with a server that speaks only 2026-07-28, with the source. The
      later steps use the version the host ends up with.
    - **What breaks Claude Code was seen, not assumed.** 2.1.323, 2.1.345,
      2.1.354 and 2.1.358 ran against local servers with about 50 different
      answers to `server/discover`. Any 4xx or 5xx, HTML, bad JSON or a cut
      connection is harmless: it goes on with `initialize`. So the check says
      nothing about those. A missing answer costs 5 seconds: a warning. It
      fails on error -32022 that names 2026-07-28 or only later versions, and
      on a server that claims 2026-07-28 and then refuses it.
    - **claude-code#116260 is not a missing fallback.** That server answers 400
      and leaves the request body unread, so the *next* request on the same
      connection fails. A new connection works, and `fetch` in Node does not
      show it. The check therefore sends both requests over one connection
      with `node:http`, and calls it a failure only if it happens twice while
      a new connection works. It is a failure for Claude Code and a warning
      for Claude and ChatGPT, whose use of connections is not known.
    - **`modern-only` still fails for Claude**, whose docs say some connections
      cannot do it. It is a warning for ChatGPT, where nothing says so.
    - A server may answer `server/discover` without a token and `initialize`
      with 401 (docsmcp.googleapis.com). Claude's sign-in is then checked as
      before. Claude Code does connect without signing in; the check says that
      the tools may ask for it and that it did not look.
    - Not checked: ChatGPT's "discover response was inconsistent". Two forum
      threads have it, and neither has a cause.
    - Compared with the version before on 38 public servers, read-only, as
      Claude and Claude Code: 71 of 76 results are the same. asdlc.io speaks
      only 2026-07-28 (now passes for Claude Code, and has the right cause for
      Claude), Microsoft's releasecommunications server is the one in #116260
      (now fails for Claude Code, warns for Claude), and docsmcp.googleapis.com
      is described above (now a warning for Claude Code).
33. **Clients registered by hand (2026-12-24).** In a study of 76 issues with a
    confirmed cause, 17 were tokens the server then refused and 6 were wrong
    settings of a hand-registered client. The check could test neither.
    - **"Needs a client ID" is a result of its own**, not a failure: status
      `need`, verdict `needs-client-id`. It covers no registration at all and a
      registration endpoint that answers 401 to everyone (Salesforce). It stays
      a failure when the host has no field for a client ID (all six have one
      today), and when client ID metadata documents are advertised but unusable.
    - **The exit code stays 1.** Scripts and the action ask "can the host
      connect as things are", and it cannot. A new code would have broken those
      that test for 1. `--client-id` is the way to 0.
    - The secret comes from `MCP_CLIENT_SECRET`, the name Claude Code and
      Codex use in their documentation. It is taken out of the environment at
      the start, so child processes do not get it, and out of every finding.
    - With `--login` the callback is the host's own. Pasting its address is
      safe: the code needs the PKCE verifier, which stays in this process. No
      second client is registered, as that would test the wrong one.
    - Tokens of a typed client are not revoked: some servers end the whole
      grant, and with it the connection a host already has.
    - How a host sends the secret is documented by none of them. VS Code and
      Codex were read in their source; the others are marked as inferred.
      The table is in `docs/reference.md`.
    - AADSTS codes are explained only where Microsoft's list, Claude's
      troubleshooting page or a confirmed thread does. Others are shown as sent.
    - Salesforce's documentation answers 403 to programs. Its recipe comes from
      search excerpts of it and from claude-ai-mcp#1093, #626 and #1070 (the
      last one is open: "Require secret"). No recipe here was run against the
      real provider, because that needs an account.
    - Left out: Claude registers with `client_secret_post` when it is listed
      (claude-ai-mcp#1043). The check still registers as a public client, so it
      misses a server that lists this method and then refuses it. (Done in 42.)
34. **The web page starts from a message, in plain words (2026-12-24).** Its
    visitors run a site, often on WordPress, and do not know what OAuth, a user
    agent or an edge is.
    - The message field is above the address and optional. The likely causes
      open between the two, so the check is always the next step. A message has
      a fragment (`#could-not-reach`) that can be shared.
    - All known messages are in the page, and matching runs in the browser, so
      pasted text is never sent. `src/web/match.ts` is shared with `explain`
      and served as a second script; the content security policy is unchanged.
    - The page's wording is its own: `src/web/words.ts` for findings and
      `src/web/messages.ts` for messages. The CLI keeps its texts. The exact
      words, recipes and sources are folded away below. Tests fail when a
      cause has no plain words, or when these use the technical terms.
    - Each answer says who has to act. Where that is someone else, there is a
      message to send them. It goes through the same redaction as the report.
    - The result says whether the chosen message fits what was found. When
      nothing was found, it lists the causes the page cannot test. A firewall
      that blocks only the app's own network is one of them, so a pass comes
      with a message for the web host too.
    - A missing challenge and missing sign-in details are one fault, shown
      once. On a WordPress site whose REST API is closed, that is the answer,
      not "the plugin has no sign-in".
    - HTTP 5xx has its own answer. "Wrong address" was misleading there.
35. **The relay names what goes wrong after consent (2026-12-24).** "I approved,
    and then nothing" had three confirmed causes that the relay blamed on the
    host. Each is now a verdict of its own.
    - **`form-action`** (claude-ai-mcp#815, confirmed by its reporter; in #683 a
      maintainer only suggests it). Browsers differ on whether it applies to the
      redirect after a form. Tried with local pages: Chromium 161 and WebKit
      27.2 block it, for 302, 303 and 307, for POST and GET forms, after a
      redirect within the server, and for a policy in a `<meta>` tag. Firefox
      162 follows it. MDN's compatibility data says the same, and the HTML
      standard repeats the check for every redirect of a navigation. So the
      relay does not name this cause when the browser is Firefox.
    - **307 and 308** (#250) count only when the redirect to the host answers a
      POST. After a redirect with 302 the browser is on GET, and a 307 is fine.
    - **`iss`** (#1154). In that report the server gave Claude's callback to
      Google, so the relay never sees the callback. It sees the redirect to
      Google, and that is what it reports. A missing `iss` counts only when the
      metadata promises one, as RFC 9207 has it; no report shows it.
    - These are verdicts only when no token request followed. Some hosts accept
      a 307, and many servers send no `iss`.
    - **Attempts.** Requests are grouped by state, code, token and session ID,
      which stay in memory. Before, one connection that worked hid another that
      failed. Discovery and registration cannot be grouped.
    - **Compressed answers** are passed on unpacked. They used to go through
      unread: the host then saw the server's own address in the metadata and
      went past the relay, and a good answer was reported as missing.
    - What the relay itself answered (server down, request too large) and a
      client that left are no longer reported as the server's answer.
    - The check warns about `form-action` on the first sign-in page only. The
      page with the Approve button may come later, so this is not a failure.
36. **Recipes for n8n and Home Assistant (2026-12-24).** Of the self-hosted
    products in "can't connect" reports since June 2026, these two came up most
    and have confirmed causes. Reproduced in Docker with n8n 3.7.5 (partly also
    2.47.7) and Home Assistant 2026.12.3, both behind Caddy.
    - Neither names itself in a header. n8n is known by its path
      `/mcp-server/http`, its error texts, its sign-in addresses, or its port
      5678 in the metadata; Home Assistant by its own error format at
      `/api/mcp`, its metadata, or `.HA_VERSION` in the folder. `/api/mcp` alone
      is not enough, because many apps use it.
    - What we said before was wrong or no help: n8n's "Authorization data is
      wrong!" was called a firewall, an address on localhost was to be "served"
      there, and Home Assistant was told to put "" in `authorization_servers`.
    - n8n needs two variables. `N8N_EDITOR_BASE_URL` alone leaves MCP Server
      Triggers on localhost. `WEBHOOK_URL` alone is enough for one hostname, but
      both keep working when the two differ.
    - Home Assistant needs both its external URL and `X-Forwarded-Proto`. Tested
      by hand: Caddy and Traefik send it, nginx and Apache do not by themselves.
    - **New warning for Claude, `sign-in-forced`:** the server is open, but its
      origin has sign-in metadata. Claude then asks for a sign-in
      (claude-ai-mcp#713; n8n documents it). It was a pass before. It stays a
      warning: we cannot see from outside whether Claude insists.
    - Any other server that sends hosts to localhost now gets "Tell the server
      its public address".
    - `scripts/verify-self-hosted.ts` runs each case: fail before, then sign in
      and list the tools as Claude, ChatGPT and Claude Code. The check runs in
      a container, because the products compare hostnames and Claude wants 443.
    - From documentation or source only: entering a header in Claude and in
      Claude Code, the menu names, Home Assistant's YAML for versions before
      2026.8, and that Claude stops asking once the metadata is gone.
    - Left out: Traefik, Caddy, Nginx Proxy Manager and Cloudflare Tunnel as
      products (they appear as the setting, not as the cause), Supabase and
      Cloudflare Workers (the reports are about the hosted service, which needs
      an account).
37. **The right address, old SSE servers and one-off failures (2026-12-24).**
    The threads were read with `gh`, read-only.
    - **Address.** In #426, #489 and #1017 the path was missing, and in #402
      and #425 a web page was entered. The check now looks on the same site and
      names an address only if it answers as an MCP server. A 401 counts only
      with a `resource_metadata` pointer, because a bare one can come from
      anything. The guesses come from 11,614 addresses in the MCP registry: 59%
      end in `/mcp` right after the host, 12% in `/api/mcp`, 3% have no path.
      `/v1/mcp` and `/api/v1/mcp` have under 1% each and are left out. The
      result still fails, since the entered address does not work.
    - A redirect to another host used to end with "register the target", even
      when the target was a home page (mcp.typeform.com). It now says so.
    - **Old SSE transport: implemented.** The check stopped at such servers,
      and failed some that Claude can use: mcp.windsor.ai/sse answers POST with
      404 and GET with a redirect to `/sse/`, which the official SDKs follow.
      A server behind sign-in would also have failed after `--login`, because
      the check then sent a POST. As in both SDKs, an address for messages on
      another origin is refused. That is one explanation offered in #981, not
      a confirmed one. Claude's own client was not seen, so this is marked
      inferred.
    - Not checked: a server at `/sse` that speaks only Streamable HTTP. By its
      docs Claude would use the old transport there. The check still passes it.
    - **One more try**, for requests that only read, and three times in a run
      at most. `server/discover` is left out: hosts do not repeat it either, and
      the only result is a warning. A firewall is named only if it gives the
      same answer twice. Registration is not repeated, so one lost answer there
      can still be taken for a refusal.
    - **Asleep.** #475 is a sleeping Render instance. #449 (TLS reset) and #953
      (DNS outage) are not, although `explain` lists the three together. The
      long wait is only for servers that take the connection, as a hosting
      platform does while it starts one. A 502 at the end of it is a dead app:
      base-onchain-production.up.railway.app does that after 15 s. The time a
      host waits is given only where it is documented (Claude 10 s, Codex 30 s).
    - **DNS at several resolvers: not done.** In #1123 and #1129 the name was
      missing for a while and was back when people looked, so asking two
      resolvers once would have found nothing. #1331 was a typo in the name,
      which a normal lookup finds. It would also send the hostname to two more
      companies by default, which `--from-cloud` does only when asked. A failed
      lookup is now repeated once, except on the page for strangers.
38. **The tested server is not trusted (2026-12-24).** A security review found
    that a hostile server could get secrets into reports, write to the terminal,
    and lead the check to other addresses.
    - **One way out.** All findings pass through `runCheck`, which hides secrets
      and control characters. Before, each step had to remember it. A secret is
      found in any encoding, and also as a piece of 8 characters, because texts
      are cut. Pieces of up to 7 characters can remain.
    - **https to http is a failure**, with `--allow-local` too. Some clients
      follow such a redirect, but the token would travel in the open.
    - **The client secret is sent only with `--login`**, and the address is shown
      first. Before, a server that gave out a code by itself got the secret
      without anyone watching.
    - **The prompt for a coding agent** has one block with the server's text, as
      JSON. The advice outside it is fixed for each cause, so it is a little
      less exact than what a person sees. The exact text is in the block.
    - **Private addresses** that a public server names are refused, as on the web
      page. Unlike there, addresses in this computer's own public network are
      allowed: people run the check next to their server. So is 198.18.0.0/15,
      which some VPN apps use for every name. Behind a proxy
      (`NODE_USE_ENV_PROXY`) the check looks at the address, but the proxy makes
      the connection, so a name that changes in between is not caught.
    - The entered address over https is not checked again: its certificate proves
      who answers.
    - An address found on the site is offered only if it is made of ordinary
      characters, since people are told to enter it.
39. **A relay that no server can end (2026-12-24).** A security review found
    that a wrong `Content-Length` ended the relay and lost the recording.
    - **The host gets what it would get without the relay**, as far as that is
      possible, else a 502. The recording names the fault, and the fault is the
      verdict when nothing worked after it.
    - **One connection per request to the server.** On a shared one, bytes left
      over from a broken answer spoiled the next request, and the wrong one was
      blamed. The price: faults that need a shared connection (32) do not show
      in the relay. The check looks for those.
    - **The recording is written every second**, not only at the end. That also
      covers a kill and a full memory, which no handler can catch.
    - **Everything kept has a limit.** The first 200 requests stay, because they
      show how it began, and so do the latest 1800. In between, requests that
      belong to no connection go first. Codes and tokens are kept as hashes; one
      in use counts as new. After a state was forgotten, the relay no longer
      says that a state was changed.
    - **Pages are changed as bytes** (latin1), so any encoding survives.
    - Text is cut before it is redacted. The last word of a cut text goes too,
      because half a secret may not look like one.
    - **The web page counts the address a request goes to**, not all that a name
      lists. Else one name could use up the limits of eight other sites. Requests
      on a connection that is still open are now counted too.
    - `record` shows control characters from a client as `?`.
    - Not limited: the log of `record`, and the number of open connections.
40. **After a second security review (2026-12-24).** It found no hole that had
    to be closed before 0.3.0, but bugs that came with the fixes and earlier work.
    - **Proxy.** With `NODE_USE_ENV_PROXY=1`, requests that do not use `fetch`
      went past the proxy, so good servers failed. They now take the same way.
    - **Our own words stay readable.** A code or token of under 8 characters is
      not hidden, and neither is one made of ordinary words. Else a server could
      blank out the reason and the fix by giving them out as a token. It can
      still hide single long words, with a visible mark.
    - The relay passes on an empty answer that is marked as compressed.
    - Known and not fixed: a relay recording still shows a code written in an
      unusual form (after `;` instead of `?` or `&`) and a secret inside
      `error_description`. We have not seen either from a real server.
41. **Texts read by people who did not know the tool (2026-12-24).** Four roles
    were played against 32 faults of the probe server: a developer, the owner of
    a WordPress site, a CI user, and someone whose connection fails after approval.
    - `--host all` marks a host as `stop`, not `ok`, when the run ended before
      the last step. With `--no-register`, the action's default, a server that
      refuses registration looked fine. The exit code stays 0: nothing failed.
    - A sign-in page whose `form-action` can stop the host is still a warning
      (35), but `fix` no longer calls it "No problem found", and a run with any
      warning no longer ends with "no problems found".
    - `fix` refuses options it used to ignore. `--no-register` was one of them,
      so it registered a client that the person had asked it not to.
    - When the sign-in server blocks the host, the firewall recipe names the
      registration and token endpoints. It named only the MCP path before.
42. **Reports of the last weeks, read again (2026-12-24).** We read about 80
    threads that were not cited here yet, and built the four gaps that had
    evidence, show from outside and have a fix.
    - **A listed method that registration refuses.** This was left out in 33.
      The check still registers without a secret. If the server lists
      `client_secret_post`, it registers for Claude once more with that. The
      two requests differ only there, so a refusal proves the cause. This
      leaves one more test client on such a server. Anthropic's docs call
      Claude a public client, but three reports show the secret method, so the
      finding is marked as inferred.
    - **Google refuses the token.** Only for `*.googleapis.com`. The answer does
      not name the missing agent setting, so the text says that it is not certain.
      For other servers, a 401 at `tools/list` after sign-in now blames the
      token, not the protocol version.
    - **Tools sent with an error status** are a failure. The check used to pass.
    - **Schemas that hide all tools** are a warning: new versions of the hosts
      drop only the one tool. Arrays without `items` count for VS Code only,
      because such a schema is valid.
    - Left out, because nothing shows from outside: blocks of single Anthropic
      addresses, and sign-ins that Claude or ChatGPT drops on its own side.
43. **The relay with the real claude.ai (2026-12-24).** One connection to our own
    probe server, with the relay behind a Cloudflare quick tunnel. Sign-in,
    token, `tools/list` and one tool call all passed, and the relay said
    "Connected".
    - Claude used what the `claude` profile expects: `python-httpx/0.28.1` up to
      the token, then `Claude-User`, its client ID metadata document, and
      `server/discover` in 2026-07-28. The requests from its servers came from
      the Anthropic addresses that we list.
    - The quick tunnel worked, so its warning now says that some people report
      failures, not that Claude often fails. It stays a warning: the reports are
      real, and one success does not refute them.
    - Not tested: a connection that fails with claude.ai, and ChatGPT.
44. **A container and a guide for Cloud Run (2026-12-24).** The files are in
    this repository, not a private one: they hold no secrets, others can use
    them, and the page and its container change together. The project ID, region
    and contact are given to the script and not stored.
    - The page cannot live under a path such as `/mcp-connect`. A subdomain per
      tool keeps the tools apart in the browser, and Cloud Run can map a
      subdomain but not a path.
    - One instance at most, because the limits are in memory. It also caps the
      cost.
    - Google's pages that we read do not say how `X-Forwarded-For` reaches the
      container. `scripts/verify-hosted.ts` tests it from outside: 35 requests
      with made-up addresses must run into the limit of one visitor. They do on
      Cloud Run, and IPv4 and IPv6 from one computer count as two visitors, so
      the last entry is the visitor's address.
    - A page for others now says that its hosting company may log visits, and
      with `--contact` how to reach whoever runs it.
    - Cloud Run takes the processor away between requests. The limits still end
      on time: we were let in again 10 minutes and 25 seconds after the start.
45. **"No problems found" is not the end (2026-12-24).** An outside reviewer
    looked at the 20 newest connection reports. Eight look like one web host's
    firewall blocking Claude's addresses, which no test from another network can
    see. Our result read as if the server were fine. Every run without a failure
    now says what it does not prove. A run that got to the end also gives a
    message for the web host, on the command line and in the report, as the web
    page did before. The page no longer says "Claude can connect".
    No more features after this until people who use the tool ask for them.
