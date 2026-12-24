// Recipes for products people host themselves: n8n and Home Assistant. Both
// build their sign-in addresses from a setting, so behind a proxy they send
// hosts to an address only they can reach.
//
// Run against the real products, except where a comment says otherwise:
// scripts/verify-self-hosted.ts, DECISIONS 35.
import type { Recipe, RecipeInput, Vars } from './recipes.ts';

const DOC = {
  n8nUrl: 'https://docs.n8n.io/deploy/host-n8n/configure-n8n/basic-configuration/configuration-examples/configure-webhook-urls-with-reverse-proxy',
  n8nServer: 'https://docs.n8n.io/connect/connect-to-n8n-mcp-server',
  n8nTrigger: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-langchain.mcptrigger',
  claudeHeaders: 'https://claude.com/docs/connectors/custom/add-unlisted#authenticate-with-request-headers',
  claudeCode: 'https://code.claude.com/docs/en/mcp',
  haMcp: 'https://www.home-assistant.io/integrations/mcp_server/',
  haHttp: 'https://www.home-assistant.io/integrations/http/',
};

const LOCAL = /https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?=[:/"]|$)/;

/** Everything the server said for this finding. */
const said = (i: RecipeInput) => [i.finding.summary, i.finding.address ?? '', ...(i.finding.evidence ?? [])].join('\n');

/** How to send a fixed token, for the hosts whose documentation says how. */
function header(i: RecipeInput, v: Vars, value: string): string | undefined {
  // Entering it comes from Claude's documentation; only the request itself was run.
  if (i.report.host === 'claude') return `add the connector again with the sign-in method "No sign-in", and a request header named Authorization with the value ${value}`;
  if (i.report.host === 'claude-code') return `run: claude mcp add --transport http <name> ${v.url} --header "Authorization: ${value}"`;
  return undefined;
}

export function selfHosted(i: RecipeInput, v: Vars): Recipe[] {
  const recipes = i.stack.selfHosted === 'n8n' ? n8n(i, v) : i.stack.selfHosted === 'home-assistant' ? homeAssistant(i, v) : [];
  return recipes.map((r) => ({ id: 'own-setting', ...r }));
}

// ---------------------------------------------------------------- n8n

function n8n(i: RecipeInput, v: Vars): Recipe[] {
  const { cause, step } = i.finding;
  const text = said(i);
  const instance = v.path.endsWith('/mcp-server/http');

  if (cause === 'sign-in-forced') {
    return [
      {
        title: 'n8n: turn on sign-in in the MCP Server Trigger',
        steps: [
          'In the MCP Server Trigger node, set Authentication to "n8n User Auth (OAuth2)", and publish the workflow again. People then sign in with their n8n account. If the option is missing, update n8n and add the node again.',
          'To keep it open to everyone, give it a hostname of its own, and let your proxy answer 404 there for everything under /.well-known/. Set WEBHOOK_URL to that hostname.',
        ],
        docs: [DOC.n8nTrigger],
      },
    ];
  }

  if (/Authorization data is wrong/.test(text)) {
    const h = header(i, v, 'Bearer <your token>');
    return [
      {
        title: 'n8n: this trigger wants a fixed token, not a sign-in',
        steps: [
          `n8n itself refuses the request, not a firewall. In the MCP Server Trigger node, set Authentication to "n8n User Auth (OAuth2)" and publish the workflow again. ${v.hostName} can then sign in. If the option is missing, update n8n and add the node again.`,
          ...(h ? [`Or keep the token, and ${h}. For "Header Auth", use the header name and value from your n8n credential instead.`] : []),
        ],
        docs: [DOC.n8nTrigger, ...(i.report.host === 'claude' ? [DOC.claudeHeaders] : i.report.host === 'claude-code' ? [DOC.claudeCode] : [])],
      },
    ];
  }

  if (/MCP access is disabled/.test(text)) {
    return [{ title: 'n8n: turn on MCP access', steps: ['As the owner or an admin, open Settings > Instance-level MCP and select Enable MCP access. Then turn on MCP for each workflow the host may use.'], docs: [DOC.n8nServer] }];
  }

  if (/requested webhook .*is not registered/.test(text)) {
    const steps = v.path.includes('/mcp-test/')
      ? [`This is the test address. It works only while the editor listens for a test event. Publish the workflow, and enter the Production URL from the MCP Server Trigger node. It has /mcp/ in place of /mcp-test/.`]
      : [
          'Publish the workflow (older versions: switch it to Active). Only published workflows answer at /mcp/.',
          `Copy the Production URL from the MCP Server Trigger node again and compare it with ${v.path}.${/\/sse$/.test(v.path) ? ' Newer versions of the node have no /sse at the end.' : ''}`,
        ];
    return [{ title: 'n8n: no published workflow has this address', steps, docs: [DOC.n8nTrigger] }];
  }

  const signIn = step.startsWith('auth.');
  if (signIn && (cause === 'resource-mismatch' || cause === 'resource-metadata' || cause === 'server-metadata' || cause === 'issuer-mismatch' || cause === 'port')) {
    const unset = LOCAL.test(text) || /:5678\b/.test(text);
    const both = `N8N_EDITOR_BASE_URL=${v.origin}/\nWEBHOOK_URL=${v.origin}/`;
    const restart = 'Restart n8n so that it reads them. In Docker, recreate the container (docker compose up -d); docker restart keeps the old values.';
    if (unset) {
      return [
        {
          title: 'n8n: set its public address',
          steps: [`n8n tells ${v.hostName} to sign in at an address only n8n itself can reach. Set both variables below. MCP Server Triggers use the second one.`, restart, 'If your webhooks are on another hostname than the editor, set each to its own.'],
          code: both,
          docs: [DOC.n8nUrl, DOC.n8nServer],
        },
      ];
    }
    if (cause === 'resource-mismatch') {
      return [
        {
          title: `n8n: tell it that MCP is served at ${v.host}`,
          steps: [
            instance ? 'n8n names the hostname of its editor. Set the variable below. It needs n8n 2.31.0 or newer.' : 'MCP Server Triggers name the hostname in WEBHOOK_URL. Set it to the one you enter.',
            'Or enter the address n8n names.',
            restart,
          ],
          code: `${instance ? 'N8N_MCP_BASE_URL' : 'WEBHOOK_URL'}=${v.origin}`,
          docs: [instance ? DOC.n8nServer : DOC.n8nUrl],
        },
      ];
    }
  }
  return [];
}

// ---------------------------------------------------------------- Home Assistant

function homeAssistant(i: RecipeInput, v: Vars): Recipe[] {
  const { cause, step } = i.finding;
  const text = said(i);
  const server = (i.report.facts?.headers.server ?? '').toLowerCase();

  if (cause === 'not-mcp' && /400: Bad Request/.test(text)) {
    return [
      {
        title: 'Home Assistant: trust your proxy',
        steps: [
          'Home Assistant refuses every request that comes through a proxy it does not know. Its log (Settings > System > Logs) says "A request from a reverse proxy was received from", with the address you need.',
          'Settings > System > Network > HTTP server: turn on "Trust X-Forwarded-For" and add that address under "Trusted proxies". Home Assistant restarts, and asks you to confirm within 5 minutes.',
          'Before version 2026.8, put the lines below in configuration.yaml and restart.',
        ],
        code: 'http:\n  use_x_forwarded_for: true\n  trusted_proxies:\n    - <address from the log>',
        docs: [DOC.haHttp],
      },
    ];
  }

  if (cause === 'not-mcp' && /404: Not Found/.test(text)) {
    return [{ title: 'Home Assistant: add the MCP server', steps: ['Settings > Devices & services > Add integration > Model Context Protocol Server. Then enter this address in the host:'], code: `${v.origin}/api/mcp`, docs: [DOC.haMcp] }];
  }

  if (cause === 'blocked' && /403: Forbidden/.test(text)) {
    return [
      {
        title: 'Home Assistant: lift the IP ban',
        steps: [
          'With ip_ban_enabled, Home Assistant blocks an address after too many failed logins, and requests without a token can count as such. The log says "Banned IP".',
          'Delete the entry from ip_bans.yaml in the configuration folder and restart. If the address is that of your proxy, set up trusted proxies too, or one visitor gets everyone banned.',
        ],
        docs: [DOC.haHttp],
      },
    ];
  }

  // Without a matching address of its own, it leaves out the issuer and writes endpoints without a host.
  if (step.startsWith('auth.') && (cause === 'issuer-mismatch' || cause === 'resource-metadata' || cause === 'no-challenge' || cause === 'resource-mismatch' || cause === 'server-metadata')) {
    const setsThem = /caddy/i.test(i.report.facts?.headers.via ?? '') || i.stack.edge === 'cloudflare';
    const h = header(i, v, 'Bearer <token>');
    return [
      {
        title: 'Home Assistant: set its public address',
        steps: [
          `Settings > System > Network > Home Assistant URL: enter ${v.origin} under "Internet". It must be the address you enter in ${v.hostName}, with the same hostname and port. Without it, Home Assistant sends out sign-in addresses that do not work.`,
          ...(setsThem ? [] : ['Your proxy must also say that the visitor came over HTTPS. Caddy, Traefik and Cloudflare do that themselves. nginx needs the lines below. Apache needs: ProxyPreserveHost On, and RequestHeader set X-Forwarded-Proto "https".']),
          ...(h ? [`Without OAuth: create a long-lived access token (your profile > Security), then ${h}. Everyone who uses it then acts as you.`] : []),
        ],
        code: setsThem || server.startsWith('apache') ? undefined : 'proxy_set_header Host $host;\nproxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\nproxy_set_header X-Forwarded-Proto $scheme;',
        docs: [DOC.haMcp, ...(h && i.report.host === 'claude' ? [DOC.claudeHeaders] : [])],
      },
    ];
  }
  return [];
}

/** Any other server that names a private address of its own in its metadata. */
export function privateAddress(i: RecipeInput, v: Vars): Recipe[] {
  const { cause, step } = i.finding;
  if (!step.startsWith('auth.') || LOCAL.test(i.report.url) || !['resource-metadata', 'resource-mismatch', 'server-metadata', 'issuer-mismatch'].includes(cause ?? '')) return [];
  const local = LOCAL.exec(i.finding.summary);
  if (!local) return [];
  return [
    {
      title: 'Tell the server its public address',
      steps: [
        `The server sends ${v.hostName} to ${local[0]}, which exists only on its own machine. Look for a setting named like "public URL", "base URL" or "external URL", and set it to the address below.`,
        'If there is none, the server builds the address from the request. Let your proxy pass the Host header on and set X-Forwarded-Proto to https, and let the server trust them.',
      ],
      code: v.origin,
      docs: [],
    },
  ];
}
