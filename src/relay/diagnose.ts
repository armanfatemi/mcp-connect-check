// From the order of requests and answers to the side that stopped, and what to
// do next.
import type { RelayEntry, RelayKind } from './relay.ts';

export interface Diagnosis {
  /** Where the connection stopped. */
  side: 'none' | 'server' | 'host' | 'before-relay' | 'unknown';
  summary: string;
  next: string;
}

const clock = (e: RelayEntry) => `${e.time.slice(11, 19)} UTC`;
export const seconds = (ms: number) => `${ms < 10_000 ? Math.round(ms / 100) / 10 : Math.round(ms / 1000)} s`;
const RUN_CHECK = 'Run the check against your server for details: npx mcp-connect-check <server-url> --login';
const SEEN = 'Seen in https://github.com/anthropics/claude-ai-mcp/issues/';
const REPORT =
  'If a firewall or CDN stands in front of the relay, look there first: a request it blocked never got here. Otherwise report it to the host with this recording and any reference ID it showed.';
const WHAT: Record<RelayKind, string> = {
  mcp: 'MCP request',
  'resource-metadata': 'resource metadata',
  'server-metadata': 'sign-in server metadata',
  register: 'client registration',
  authorize: 'sign-in page',
  token: 'token request',
  other: 'request',
};
const nameOf = (e: RelayEntry) =>
  e.kind === 'mcp' ? `${e.rpc ?? e.method}${e.authenticated ? ' with a token' : ''}` : e.kind === 'other' ? `${e.method} ${e.path.split('?')[0]}` : WHAT[e.kind];

const DOWN: Record<string, string> = {
  ECONNREFUSED: 'nothing is listening at its address',
  ENOTFOUND: 'its hostname was not found',
  EAI_AGAIN: 'its hostname could not be looked up',
  ECONNRESET: 'it closed the connection without an answer',
  ETIMEDOUT: 'it did not answer in time',
  HPE_HEADER_OVERFLOW: 'the headers of its answer are larger than 64 kB',
};

const good = (e: RelayEntry) => e.status >= 200 && e.status < 400 && e.rpcError === undefined && !e.noReply && !e.brokenOff && !e.relayError;
const connected = (e: RelayEntry) => (e.rpc === 'tools/list' || e.rpc === 'tools/call') && good(e);
const cameBack = (e: RelayEntry) => !!e.codeIssued || !!e.callback;

/** Leave out what is normal: the 401 that starts sign-in, optional metadata addresses, and the optional GET and DELETE on the MCP endpoint. */
const isStep = (e: RelayEntry) =>
  (e.kind !== 'other' || cameBack(e) || !!e.signInAt || (e.attempt !== undefined && ((e.method === 'POST' && !good(e)) || !!e.fault))) &&
  !(e.kind.endsWith('-metadata') && e.status >= 400 && !e.relayError && !e.fault) &&
  // Refusing server/discover is how an older server answers. The host goes on with initialize.
  !(e.rpc === 'server/discover' && (e.rpcError !== undefined || (e.status >= 400 && e.status < 500 && ![401, 403, 429].includes(e.status)))) &&
  !(e.kind === 'mcp' && !e.relayError && !e.fault && (!e.rpc || (e.status === 401 && !e.authenticated)));

/** Several people or hosts can connect at once, and a host can try again. Judge each attempt by its own requests. */
export function diagnose(entries: RelayEntry[], o: { externalAuth?: boolean } = {}): Diagnosis {
  const ids = [...new Set(entries.map((e) => e.attempt).filter((n) => n !== undefined))];
  if (!ids.length) return diagnoseOne(entries, o);
  const tries = ids.map((id) => {
    const own = entries.filter((e) => e.attempt === id);
    return { own, first: own[0].seq, last: own.at(-1)!.seq, d: diagnoseOne(own, o) };
  });
  // A failure before any attempt could be told apart, such as a refused registration, after everything else.
  const end = Math.max(...tries.map((t) => t.last));
  const rest = entries.filter((e) => e.seq > end);
  const lastRest = rest.filter(isStep).at(-1);
  if (lastRest && !good(lastRest)) tries.push({ own: rest, first: rest[0].seq, last: rest.at(-1)!.seq, d: diagnoseOne(rest, o) });

  // An attempt that ended before the next one began was replaced by it.
  const newest = Math.max(...tries.map((t) => t.first));
  const current = tries.filter((t) => t.last >= newest);
  const worked = current.filter((t) => t.d.side === 'none');
  if (!worked.length) return current.at(-1)!.d;
  // Hosts open spare sessions, and people close sign-in pages. That is no failure next to one that worked.
  const failed = current.filter((t) => t.d.side === 'server' || (t.d.side === 'host' && t.own.some((e) => cameBack(e) || e.kind === 'token'))).at(-1);
  if (!failed) return worked[0].d;
  return { ...failed.d, summary: `One connection worked, and another at the same time did not. ${failed.d.summary}` };
}

function diagnoseOne(entries: RelayEntry[], o: { externalAuth?: boolean }): Diagnosis {
  if (!entries.length) {
    return {
      side: 'before-relay',
      summary: 'No request reached the relay.',
      next: 'Check the address you gave the host and the tunnel in front of the relay. If your own browser can open that address, the host never sent anything, or its network cannot reach yours.',
    };
  }
  const listed = entries.find(connected);
  if (listed) {
    return { side: 'none', summary: `The host connected: ${listed.rpc} worked at ${clock(listed)}.`, next: 'If tools are still missing in the host, the problem is after the connection: look at the host’s own settings for this server.' };
  }

  const steps = entries.filter(isStep);
  const latest = entries.at(-1)!;
  const last = latest.relayError ? latest : steps.at(-1);
  if (!last) {
    const missing = entries.filter((e) => e.kind.endsWith('-metadata'));
    const other = missing.find((e) => e.status !== 404);
    return {
      side: missing.length ? 'server' : 'unknown',
      summary: other
        ? `The host was asked to sign in, but your server answered the ${WHAT[other.kind]} with HTTP ${other.status} at ${clock(other)}.`
        : missing.length
          ? 'The host was asked to sign in, but none of the metadata addresses it tried exist on your server.'
          : `The host sent ${entries.length} request${entries.length === 1 ? '' : 's'} and stopped before signing in.`,
      next: other?.status === 403 ? 'If your application log does not show this request, a firewall or CDN in front of the server answered it.' : RUN_CHECK,
    };
  }
  if (last.relayError) {
    if (last.status === 502) {
      const why = DOWN[last.relayError] ?? (last.relayError.startsWith('HPE_') ? 'its answer is not valid HTTP' : undefined);
      return { side: 'server', summary: `Your server did not answer the relay at ${clock(last)}: ${why ? `${why} (${last.relayError})` : last.relayError}.`, next: 'Check that the server is running and that the relay was given the right URL. Then start the relay again and connect once more.' };
    }
    return { side: 'unknown', summary: `The ${nameOf(last)} at ${clock(last)} did not get past the relay: ${last.relayError}.`, next: 'Your server did not see this request. Try to connect once more.' };
  }
  if (last.fault) {
    return {
      side: 'server',
      summary: `Your server's answer to ${nameOf(last)} at ${clock(last)} (HTTP ${String(last.status).padStart(3, '0')}) is broken: ${last.fault}.`,
      next: /Content-Length/.test(last.fault)
        ? 'Content-Length must count bytes, not characters: "ü" is two bytes. Leave the header to your framework, or use Buffer.byteLength(text) in Node.js and len(text.encode()) in Python. A proxy that changes the body must change the header too.'
        : /Content-Encoding/.test(last.fault)
          ? 'Look for a proxy that unpacks the answer and leaves the header, or a server that sets the header without compressing.'
          : 'Hosts differ in what they make of this, so correct it first. Look at the code or the proxy that writes this answer.',
    };
  }
  if (last.brokenOff?.by === 'client') {
    const waited = seconds(last.brokenOff.ms);
    // Hosts wait 10 seconds or more. Someone who leaves sooner had another reason.
    return last.brokenOff.ms < 5000
      ? { side: 'unknown', summary: `The other side closed the connection ${waited} after it sent ${nameOf(last)} at ${clock(last)}, before your server had answered.`, next: 'That is too soon for a timeout. Someone may have cancelled, or the tunnel broke off. Try to connect once more.' }
      : { side: 'server', summary: `Your server had not finished answering ${nameOf(last)}, sent at ${clock(last)}, when the host gave up after ${waited}.`, next: 'Make this answer faster, or look for a handler that never returns or a proxy that holds the response back. Claude waits 10 s for a sign-in request and 30 s for a token refresh.' };
  }
  if (last.brokenOff) {
    return { side: 'server', summary: `Your server broke off its answer to ${nameOf(last)} after ${seconds(last.brokenOff.ms)}, at ${clock(last)}.`, next: 'Look in your server log for a crash at that time, or for a proxy in front of the server that ends slow answers.' };
  }
  if (last.status === 0) {
    return { side: 'server', summary: `Your server had not answered ${nameOf(last)}, sent at ${clock(last)}, when the recording ended.`, next: 'If you waited long enough, look for a handler that never returns, or a proxy that holds the response back.' };
  }
  if (last.noReply) {
    return { side: 'server', summary: `Your server answered ${nameOf(last)} with HTTP ${last.status} at ${clock(last)}, but there was no JSON-RPC answer in it.`, next: 'The body must be the JSON-RPC answer with the same id, as JSON or as an event stream. Look for a web page or an empty body sent instead, or a stream that ends too early.' };
  }
  if (!good(last)) return refused(last);

  const silent = `The host sent nothing more before the recording ended.`;
  if (last.kind === 'token') {
    const t = last.tokenResponse;
    const odd = [
      t?.missing ? 'there is no access_token in it' : '',
      t && !t.missing && String(t.token_type).toLowerCase() !== 'bearer' ? `token_type is ${JSON.stringify(t.token_type) ?? 'missing'}, not "Bearer"` : '',
      t && t.expires_in !== undefined && typeof t.expires_in !== 'number' ? 'expires_in is not a number' : '',
    ].filter(Boolean);
    if (odd.length) return { side: 'server', summary: `The token request at ${clock(last)} was answered, but the host did not use the token: ${odd.join(', and ')}.`, next: 'Correct the token response and try again.' };
    return { side: 'host', summary: `The host got a token at ${clock(last)} and never used it. ${silent}`, next: `Your server answered every request the relay saw. ${REPORT}` };
  }
  if (cameBack(last)) return afterConsent(last);
  if (last.signInAt) {
    const { host, answersTo } = last.signInAt;
    return answersTo === 'host'
      ? {
          side: 'server',
          summary: `Your server sent the browser to ${host} at ${clock(last)} and told it to return straight to the host, not to your server. The host never asked for a token.`,
          next: `The answer then comes from ${host}, not from the issuer in your metadata, and a host that compares the two stops (RFC 9207). Register a callback on your own server with ${host}. There, issue your own code and send the browser to the host with it, and with your own iss. ${SEEN}1154`,
        }
      : {
          side: 'unknown',
          summary: `Your server sent the browser to ${host} to sign in at ${clock(last)}. From there it returns to your server's own address, not to the relay.`,
          next: 'The relay cannot follow this kind of sign-in, and it may fail only because of the relay. Test it without the relay: npx mcp-connect-check <server-url> --login',
        };
  }
  if (last.kind === 'mcp') {
    return { side: 'host', summary: `Your server answered ${nameOf(last)} at ${clock(last)}. ${silent}`, next: `To rule out something in the answer itself, run the check too. ${REPORT}` };
  }
  if (last.kind === 'authorize') {
    return { side: 'unknown', summary: `The sign-in page opened at ${clock(last)}, but sign-in did not finish.`, next: 'If the page showed an error, such as an unknown redirect address, start there. If you did approve, look at what your sign-in page does after that: it must send the browser back to the host with a code.' };
  }
  return {
    side: 'unknown',
    summary: `The host got the answer to its ${nameOf(last)} at ${clock(last)} and stopped there.`,
    next: o.externalAuth
      ? 'Your sign-in server is on another host, so its requests do not pass through the relay. Look in its own logs for what came next.'
      : last.kind === 'register'
        ? 'The host should open your sign-in page next. If it did not open, look at the authorization_endpoint in your metadata.'
        : `The host may not accept what the metadata says, or could not reach the sign-in server it names. ${RUN_CHECK}`,
  };
}

const TOKEN_ERRORS: Record<string, string> = {
  invalid_grant: 'Your sign-in server did not accept the code or the refresh token. Look for a code that was used twice or had expired, a redirect_uri that differs from the one at sign-in, or a PKCE check that fails.',
  invalid_request: 'Your sign-in server could not read the request. It must accept form-encoded fields (application/x-www-form-urlencoded), not only JSON.',
  invalid_client: 'Your sign-in server did not accept the client. Look for a registration that was not saved, or a client secret that it demands from a public client.',
  invalid_scope: 'The host asked for scopes your sign-in server does not grant. Name the right ones in scopes_supported of the resource metadata.',
  invalid_target: 'Your sign-in server does not know the resource. It must accept the MCP URL as the resource parameter. Through the relay it gets your own address.',
};

/** The server answered with an error. */
function refused(last: RelayEntry): Diagnosis {
  const error = last.rpcError !== undefined ? `JSON-RPC error ${last.rpcError}` : `HTTP ${last.status}${last.oauthError ? ` (${last.oauthError})` : ''}`;
  return {
    side: 'server',
    summary: `Your server answered ${last.kind === 'mcp' ? '' : 'the '}${nameOf(last)} with ${error} at ${clock(last)}.`,
    next:
      last.kind === 'mcp' && last.authenticated && last.status === 401
        ? 'It refused a token the host sent. Check the audience, issuer and expiry your server expects.'
        : last.status === 403
          ? 'If your application log does not show this request, a firewall or CDN in front of the server answered it.'
          : last.status >= 500
            ? 'Look in your server log at that time. If the request is not there, a proxy in front of the server sent the error.'
            : last.kind === 'mcp' && last.status === 404
              ? 'There is no MCP endpoint at that address. Check the path of the URL you gave the relay.'
              : last.status === 421
                ? 'The server does not accept its own hostname. Add it to the allowed hosts of your MCP SDK (its protection against DNS rebinding).'
                : (TOKEN_ERRORS[last.oauthError ?? ''] ?? RUN_CHECK),
  };
}

/** The browser was sent back to the host, and no token request followed. */
function afterConsent(last: RelayEntry): Diagnosis {
  const b = last.callback;
  const nothing = 'The host never asked for a token.';
  // Firefox does not apply form-action to redirects, so there it cannot be the cause. On iOS it is WebKit, and says FxiOS.
  const csp = /\bFirefox\//.test(last.headers['user-agent'] ?? '') ? undefined : b?.formAction;
  if (b && csp) {
    return {
      side: 'server',
      summary: `Your server sent the browser back to ${b.host} at ${clock(last)}, but the Content-Security-Policy of your consent page ${csp.sure ? 'does not allow that' : 'may not have allowed that'}: "${csp.directive}". ${nothing}`,
      next: `Chrome, Edge and Safari then stay on the page without an error. Firefox does not. Add the host to the directive (${withSource(csp.directive, b.host)}), or remove form-action from that page. ${SEEN}815`,
    };
  }
  if (last.method === 'POST' && (last.status === 307 || last.status === 308)) {
    return {
      side: 'server',
      summary: `Your consent form was answered with HTTP ${last.status} at ${clock(last)}, so the browser repeated the POST at ${b?.host ?? 'the host'}, which expects a GET. ${nothing}`,
      next: `Answer with 302 or 303. In Next.js: NextResponse.redirect(url, 302). In FastAPI and Starlette: RedirectResponse(url, status_code=302). ${SEEN}250`,
    };
  }
  if (b?.error === 'access_denied') {
    return { side: 'unknown', summary: `Your server sent the browser back at ${clock(last)} with access_denied: the sign-in was declined.`, next: 'Connect again and approve. If you did approve, look at why your server treats that as a refusal.' };
  }
  if (b?.error) {
    return { side: 'server', summary: `Your server sent the browser back with the error ${b.error} at ${clock(last)}, not with a code.`, next: TOKEN_ERRORS[b.error] ?? 'Look in the log of your sign-in server for the reason.' };
  }
  if (b?.state) {
    return { side: 'server', summary: `Your server sent the browser back with a code at ${clock(last)}, but ${b.state === 'missing' ? 'without the state the host had sent' : 'with another state than the host had sent'}. ${nothing}`, next: 'Return the state parameter exactly as it came. A host rejects an answer without it.' };
  }
  if (b?.issuer) {
    const { sent, metadata } = b.issuer;
    return {
      side: 'server',
      summary: sent
        ? `Your server sent the browser back with iss=${sent} at ${clock(last)}, but its metadata says the issuer is ${metadata}. ${nothing}`
        : `Your server sent the browser back without iss at ${clock(last)}, although its metadata promises one (authorization_response_iss_parameter_supported). ${nothing}`,
      next: `Send the issuer from your metadata as iss, character for character. A host that compares them stops at a difference (RFC 9207). ${SEEN}1154`,
    };
  }
  return {
    side: 'host',
    summary: `Your server sent the browser back with a code at ${clock(last)}, but the host never asked for a token.`,
    next: `Look at the browser: did it leave your page and reach the host? A content blocker can stop it. If it did, your server answered every request the relay saw. ${REPORT}`,
  };
}

/** The directive with the callback's host added. 'none' does not combine with anything. */
function withSource(directive: string, host: string): string {
  const source = host.endsWith(':') ? host : /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host) ? `http://${host}` : `https://${host}`;
  return `${directive.replace(/\s+'none'/i, '')} ${source}`;
}
