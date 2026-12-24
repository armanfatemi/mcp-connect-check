// Fix recipes: the exact change for a cause, on a given stack.
//
// Checked against each project's documentation or source on 2026-12-23; the
// SDK, nginx, WordPress, n8n, Home Assistant and LiteSpeed ones were also run (scripts/verify-*.ts,
// and DECISIONS 30 for LiteSpeed), except the one for port 443. Where nothing
// specific is known, the check's own fix is used, never a guess.
import type { Cause, Finding, Report } from '../check/run.ts';
import { DOCS } from '../check/sources.ts';
import { ANTHROPIC_EGRESS, HOSTS, concreteRedirect } from '../hosts.ts';
import { privateAddress, selfHosted } from './self-hosted.ts';
import type { ProjectKind, Stack } from './stack.ts';

export interface Recipe {
  /** Lets the web page find its own, plainer words for this recipe. */
  id?: 'wp-rest-closed' | 'wp-well-known' | 'wp-no-sign-in' | 'wp-no-route' | 'wp-permalinks' | 'own-setting';
  title: string;
  steps: string[];
  code?: string;
  docs: string[];
  /** The steps are the finding's own text, which can quote the server. */
  quotesFinding?: true;
  /** Names in this recipe that the server chose. */
  serverNames?: string[];
}

export interface RecipeInput {
  finding: Finding;
  report: Report;
  stack: Stack;
}

export interface Vars {
  host: string;
  origin: string;
  path: string;
  url: string;
  /** Anthropic's ranges, when the host is Claude. */
  ranges?: string[];
  /** Where the host publishes its ranges, when they are too many to list. */
  rangesUrl?: string;
  /** The callback as people have to allow it. */
  redirect: string;
  /** The host picks a new port for its callback at every sign-in. */
  anyPort: boolean;
  hostName: string;
}

const DOC = {
  cfSkip: 'https://developers.cloudflare.com/waf/custom-rules/skip/options/',
  cfBot: 'https://developers.cloudflare.com/bots/get-started/bot-fight-mode/',
  cfAi: 'https://developers.cloudflare.com/bots/additional-configurations/block-ai-bots/',
  aws: 'https://docs.aws.amazon.com/waf/latest/developerguide/aws-managed-rule-groups-bot.html',
  awsScope: 'https://docs.aws.amazon.com/waf/latest/developerguide/waf-ai-security-example-scope-down.html',
  vercel: 'https://vercel.com/docs/vercel-firewall/vercel-waf/managed-rulesets',
  vercelProtection: 'https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection',
  litespeed: 'https://docs.openlitespeed.org/security/recaptcha/',
  apacheAlias: 'https://httpd.apache.org/docs/2.4/mod/mod_alias.html#redirectmatch',
  wpRest: 'https://developer.wordpress.org/rest-api/frequently-asked-questions/',
  wpAuth: 'https://developer.wordpress.org/rest-api/using-the-rest-api/authentication/',
  wpHeader: 'https://developer.wordpress.org/rest-api/frequently-asked-questions/#why-is-authentication-not-working',
  wpPermalinks: 'https://wordpress.org/documentation/article/settings-permalinks-screen/',
  wpNginx: 'https://developer.wordpress.org/advanced-administration/server/web-server/nginx/',
  claudeHeaders: 'https://claude.com/docs/connectors/custom/add-unlisted#authenticate-with-request-headers',
  nginx: 'https://nginx.org/en/docs/http/ngx_http_proxy_module.html',
  ts2: 'https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/authorization.md',
  ts2Legacy: 'https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/legacy-clients.md',
  ts1: 'https://github.com/modelcontextprotocol/typescript-sdk/tree/v1.x',
  py: 'https://github.com/modelcontextprotocol/python-sdk/blob/main/docs/run/deploy.md',
  pyAuth: 'https://github.com/modelcontextprotocol/python-sdk/blob/main/docs/run/authorization.md',
  fastmcp: 'https://github.com/jlowin/fastmcp/blob/main/docs/deployment/http.mdx',
  fastmcpAuth: 'https://github.com/jlowin/fastmcp/blob/main/docs/servers/auth/remote-oauth.mdx',
};

const PROJECT_NAME: Record<ProjectKind, string> = {
  'ts-v2': 'MCP TypeScript SDK v2',
  'ts-v1': 'MCP TypeScript SDK v1',
  'python-v2': 'MCP Python SDK 2.x',
  'python-v1': 'MCP Python SDK 1.x',
  fastmcp: 'FastMCP',
};

type PerProject = Partial<Record<ProjectKind, (v: Vars) => Omit<Recipe, 'title'>>>;

// ---------------------------------------------------------------- firewalls

function firewall(i: RecipeInput, v: Vars): Recipe[] {
  const from = v.ranges ? ` and ip.src in {${v.ranges.join(' ')}}` : '';
  const limit = v.rangesUrl ? `Limit it to the addresses in ${v.rangesUrl}, which change, or to your MCP path and /.well-known/.` : 'Limit it to your MCP path and /.well-known/.';
  const scope = v.ranges ? '' : ` This rule covers everyone. ${limit}`;
  switch (i.stack.edge) {
    case 'cloudflare':
      return [
        {
          title: 'Cloudflare: let the host through',
          steps: [
            'Security > Settings > Bot traffic > AI Crawler and Agent access policies: set Agent to "Allow (do not block)". A skip rule may not override this setting.',
            `Security rules > Create rule > Custom rules: paste the expression below, choose the action Skip, and tick "All managed rules" and "All Super Bot Fight Mode rules". Put it above any rule that blocks.${scope}`,
            'On the Free plan, also turn off Bot Fight Mode (Security > Settings > Bot traffic). No custom rule can skip it.',
          ],
          code: `(http.host eq "${v.host}"${from})`,
          docs: [DOC.cfAi, DOC.cfSkip, DOC.cfBot],
        },
      ];
    case 'aws':
      return [
        v.ranges
          ? {
              title: 'AWS WAF: allow the host before other rules run',
              steps: [
                `Create an IP set with ${v.ranges.join(' and ')}.`,
                'Add this rule to your web ACL with a lower priority number than every other rule. Lower numbers run first, and Allow ends the evaluation.',
              ],
              code: JSON.stringify(
                {
                  Name: 'AllowAnthropic',
                  Priority: 0,
                  Statement: { IPSetReferenceStatement: { ARN: '<your IP set ARN>' } },
                  Action: { Allow: {} },
                  VisibilityConfig: { SampledRequestsEnabled: true, CloudWatchMetricsEnabled: true, MetricName: 'AllowAnthropic' },
                },
                null,
                2,
              ),
              docs: [DOC.aws],
            }
          : {
              title: 'AWS WAF: keep Bot Control off the MCP paths',
              steps: [
                `In the Bot Control rule group, add a scope-down statement so it does not run on ${v.path} and /.well-known/.`,
                'Overriding CategoryAI alone may not be enough: CategoryHttpLibrary and SignalNonBrowserUserAgent block programs too.',
              ],
              docs: [DOC.awsScope, DOC.aws],
            },
      ];
    case 'vercel':
      return [
        {
          title: 'Vercel: let the host through',
          steps: [
            `Firewall > add a custom rule: ${v.ranges ? `IP Address is in ${v.ranges.join(', ')}` : `Request Path starts with ${v.path}`}, with the action Bypass.`,
            'Or turn off blocking of AI assistants with the commands below.',
            'If the address is a preview deployment, Deployment Protection blocks it. Use the production domain instead.',
          ],
          code: 'vercel firewall managed-rulesets update ai-bots --group ai-assistants --action off --yes\nvercel firewall publish',
          docs: [DOC.vercel, DOC.vercelProtection],
        },
      ];
    default:
      return [
        {
          title: 'Let the host through your firewall',
          steps: [
            'Find the rule: look in the log of your firewall, CDN or proxy for the refused request. Your app log will not show it.',
            `${i.finding.cause === 'ua-blocked' && i.finding.step === 'auth.server' ? 'On the sign-in server, exempt /.well-known/, the registration endpoint and the token endpoint' : `Exempt ${v.path} and /.well-known/`} from that rule${v.ranges ? `, or allow ${v.ranges.join(' and ')}` : ''}.`,
          ],
          docs: v.ranges ? ['https://platform.claude.com/docs/en/api/ip-addresses'] : [],
        },
      ];
  }
}

function botCheck(i: RecipeInput, v: Vars): Recipe[] {
  const vendor = i.finding.challenge;
  if (vendor !== 'litespeed') return firewall(vendor === 'cloudflare' || vendor === 'aws' ? { ...i, stack: { ...i.stack, edge: vendor } } : i, v);
  // Not a rewrite rule: [E=verifycaptcha:off] did nothing against a server-wide CAPTCHA and brought one up in OpenLiteSpeed.
  const allow = v.ranges?.map((r) => `${r}T`).join(', ');
  return [
    {
      title: 'LiteSpeed: let the host past the CAPTCHA',
      steps: [
        'A rule in .htaccess cannot turn this off, because the CAPTCHA is a setting of the whole server. On shared hosting, send your provider the message below.',
        allow
          ? `On your own server: WebAdmin console > Server > Security > Access Control > Allowed List. Keep what is there (normally ALL), add ${allow}, and restart LiteSpeed. The T at the end means trusted, and only trusted addresses skip the CAPTCHA.`
          : 'On your own server: WebAdmin console > Server > Security > CAPTCHA Protection.',
        'Do not test with curl: LiteSpeed lets it past the CAPTCHA.',
      ],
      code: allow
        ? `LiteSpeed shows its CAPTCHA to API clients of ${v.host} that cannot solve it. Please add these addresses to the server's Allowed List as trusted, with the T at the end: ${allow}`
        : `LiteSpeed shows its CAPTCHA to API clients of ${v.host} that cannot solve it. Please turn CAPTCHA protection off for this site.`,
      docs: [DOC.litespeed],
    },
  ];
}

// ---------------------------------------------------------------- WordPress

const HTACCESS_AUTH = 'RewriteEngine On\nRewriteRule .* - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization}]';
const APACHE_DOTFILES = '# In .htaccess, in place of: RedirectMatch 403 "/\\..*"\nRedirectMatch 403 "/\\.(?!well-known/).*"\n\n# In .htaccess, above: RewriteRule (^|/)\\. - [F]\nRewriteEngine On\nRewriteRule ^\\.well-known/ /index.php [L]';
const NGINX_DOTFILES = '# In the server block. ^~ makes it win over: location ~ /\\. { deny all; }\nlocation ^~ /.well-known/ {\n    try_files $uri /index.php?$args;\n}';

/** What goes wrong on WordPress sites. Run against real ones, except where a comment says otherwise: scripts/verify-wordpress.ts, DECISIONS 30. */
function wordpress(i: RecipeInput, v: Vars): Recipe[] {
  const { cause, summary, evidence = [] } = i.finding;
  const server = (i.report.facts?.headers.server ?? '').toLowerCase();
  const seen = [summary, ...evidence].join('\n');

  const all = [i.report.url, ...i.report.findings.flatMap((f) => [f.summary, ...(f.evidence ?? [])])].join('\n');
  if (/rest_(not_logged_in|cannot_access)/.test(cause === 'registration-error' ? seen : cause === 'no-challenge' ? all : '')) {
    // Sign-in can live under another name than the MCP endpoint. JSON from PHP has \/ for /.
    const names = [...new Set([...all.matchAll(/(?:\/wp-json\\?\/|rest_route=\/)([\w-]+)\\?\//g)].map((m) => m[1].slice(0, 40)))].slice(0, 5);
    return [
      {
        id: 'wp-rest-closed',
        title: 'WordPress: let the MCP plugin past the "logged-in users only" rule',
        steps: [
          'Something on the site closes the REST API to visitors, so the MCP plugin cannot start a sign-in. Search functions.php, wp-content/mu-plugins and your snippets for rest_authentication_errors. If a security plugin does it, exempt the MCP plugin in its settings.',
          'If it is your own code, add this as the first line inside that function. The rest of the API stays closed, and the MCP plugin still checks sign-in itself.',
        ],
        code: `if ( preg_match( '#^/(${names.join('|') || '<namespace of the MCP plugin>'})/#', $GLOBALS['wp']->query_vars['rest_route'] ?? '' ) ) return $result;`,
        docs: [DOC.wpRest],
        serverNames: names,
      },
    ];
  }

  if ((cause === 'resource-metadata' || cause === 'server-metadata') && /\/\.well-known\/\S*( which answers|:) HTTP 403/.test(seen)) {
    const known = server.startsWith('nginx') ? [NGINX_DOTFILES] : /^(apache|litespeed)/.test(server) ? [APACHE_DOTFILES] : [APACHE_DOTFILES, NGINX_DOTFILES];
    return known.map((code) => ({
      id: 'wp-well-known',
      title: `WordPress on ${code === NGINX_DOTFILES ? 'nginx' : 'Apache or LiteSpeed'}: open /.well-known/`,
      steps: [
        'A rule that hides files starting with a dot usually hides /.well-known/ too, where sign-in starts. Keep the rule, and exempt that folder:',
        'If you have no such rule, a security plugin or your hosting provider blocks the folder. Ask them to let /.well-known/ reach WordPress.',
      ],
      code,
      docs: [code === NGINX_DOTFILES ? DOC.wpNginx : DOC.apacheAlias],
    }));
  }

  // nginx and LiteSpeed pass the header on by themselves.
  if (cause === 'token-refused' && !/^(nginx|litespeed)/.test(server)) {
    return [
      {
        title: 'WordPress on Apache: pass the Authorization header to PHP',
        steps: [
          'The token probably never reached WordPress: Apache drops the Authorization header when PHP runs as FastCGI (PHP-FPM). WordPress has a rule against that, which is missing from some .htaccess files.',
          'In WordPress, open Settings > Permalinks and press Save Changes. That writes the rule again. If WordPress cannot change .htaccess, put the lines below at its top.',
          'To check, open Tools > Site Health: it says when the Authorization header is missing. If the header is there, the plugin itself refused the token.',
        ],
        code: HTACCESS_AUTH,
        docs: [DOC.wpHeader],
      },
    ];
  }

  if (cause === 'resource-metadata' && summary.startsWith('No protected resource metadata') && i.finding.status === 'fail') {
    const steps = [
      `This plugin offers no OAuth sign-in at this address. The official MCP Adapter has none of its own. If your plugin has a setting for it, turn it on; otherwise add a plugin that brings it. Agent Connector for WP, for example, adds sign-in to the official adapter's address.`,
      // Entering a header in the host comes from Claude's documentation; only the request itself was run.
      `Without OAuth: create an application password under Users > Profile, for a user with no more rights than needed. In ${v.hostName}, add a request header named Authorization with the output of the command below as its value. Everyone who uses that connector then acts as that user.`,
      'Application passwords need HTTPS, and Wordfence turns them off by default (its option is called "Disable WordPress application passwords").',
    ];
    return [{ id: 'wp-no-sign-in', title: 'WordPress: add a way to sign in', steps, code: `printf 'Basic %s\\n' "$(printf '%s' '<user>:<application password>' | base64 | tr -d '\\n')"`, docs: [...(i.report.host === 'claude' ? [DOC.claudeHeaders] : []), DOC.wpAuth, 'https://github.com/soflyy/agent-connector-for-wp'] }];
  }

  if (cause === 'not-mcp') {
    const root = v.origin + (/^(.*)\/wp-json(\/|$)/.exec(v.path)?.[1] ?? '');
    if (/rest_no_route/.test(seen)) {
      return [
        {
          id: 'wp-no-route',
          title: 'WordPress: nothing is registered at this address',
          steps: [
            'WordPress answers, but no plugin serves this path. Check that the MCP plugin is active and its MCP server is turned on, and copy the address from its settings.',
            `${root}/wp-json/ lists every route the site has. Some plugins add theirs only over HTTPS.`,
          ],
          docs: [DOC.wpRest],
        },
      ];
    }
    return [
      {
        id: 'wp-permalinks',
        title: 'WordPress: turn on pretty permalinks',
        steps: [
          `Open ${root}/wp-json/ in a browser. If it shows a web page or "Not Found" instead of JSON, WordPress does not get these requests: go to Settings > Permalinks, choose anything except Plain, and press Save Changes.`,
          'If it shows JSON, the address is wrong. Copy it from the settings of the MCP plugin.',
        ],
        docs: [DOC.wpPermalinks],
      },
    ];
  }
  return [];
}

// ---------------------------------------------------------------- SDK settings

const HOST_CHECK: PerProject = {
  'ts-v2': (v) => ({ steps: ['Name your public hostname when you create the app:'], code: `const app = createMcpExpressApp({ host: '0.0.0.0', allowedHosts: ['${v.host}', 'localhost', '127.0.0.1'] });`, docs: [DOC.ts2] }),
  'ts-v1': (v) => ({ steps: ['Name your public hostname when you create the app:'], code: `const app = createMcpExpressApp({ host: '0.0.0.0', allowedHosts: ['${v.host}', 'localhost', '127.0.0.1'] });`, docs: [DOC.ts1] }),
  'python-v2': (v) => ({
    steps: ['Pass the public hostname where you run the server (run() or streamable_http_app()):'],
    code: `from mcp.server.transport_security import TransportSecuritySettings\n\nmcp.run(\n    transport="streamable-http",\n    transport_security=TransportSecuritySettings(\n        allowed_hosts=["${v.host}", "${v.host}:*", "localhost:*", "127.0.0.1:*"],\n    ),\n)`,
    docs: [DOC.py],
  }),
  'python-v1': (v) => ({
    steps: ['Pass the public hostname when you create the server:'],
    code: `from mcp.server.fastmcp import FastMCP\nfrom mcp.server.transport_security import TransportSecuritySettings\n\nmcp = FastMCP(\n    "my-server",\n    transport_security=TransportSecuritySettings(\n        allowed_hosts=["${v.host}", "${v.host}:*", "localhost:*", "127.0.0.1:*"],\n    ),\n)`,
    docs: [DOC.py],
  }),
  fastmcp: (v) => ({ steps: ['Pass the public hostname where you run the server:'], code: `mcp.run(transport="http", allowed_hosts=["${v.host}"])`, docs: [DOC.fastmcp] }),
};

const STATELESS: PerProject = {
  'ts-v2': () => ({ steps: ['createMcpHandler answers each request on its own, with no session to lose. Pass it a function that builds a new server:'], code: 'const node = toNodeHandler(createMcpHandler(buildServer));\napp.all("/mcp", (req, res) => void node(req, res, req.body));', docs: [DOC.ts2Legacy] }),
  'ts-v1': () => ({
    steps: ['Answer each POST with a new server and transport, and no session:'],
    code: 'app.post("/mcp", async (req, res) => {\n  const server = buildServer();\n  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });\n  res.on("close", () => { transport.close(); server.close(); });\n  await server.connect(transport);\n  await transport.handleRequest(req, res, req.body);\n});',
    docs: [DOC.ts1],
  }),
  'python-v2': () => ({ steps: ['Turn sessions off where you run the server:'], code: 'mcp.run(transport="streamable-http", stateless_http=True)', docs: [DOC.py] }),
  'python-v1': () => ({ steps: ['Turn sessions off when you create the server:'], code: 'mcp = FastMCP("my-server", stateless_http=True)', docs: [DOC.py] }),
  fastmcp: () => ({ steps: ['Turn sessions off where you run the server:'], code: 'mcp.run(transport="http", stateless_http=True)', docs: [DOC.fastmcp] }),
};

const STREAMABLE: PerProject = {
  'ts-v2': () => ({ steps: ['Serve the endpoint with createMcpHandler. It speaks Streamable HTTP to old and new clients:'], code: 'const node = toNodeHandler(createMcpHandler(buildServer));\napp.all("/mcp", (req, res) => void node(req, res, req.body));', docs: [DOC.ts2Legacy] }),
  'ts-v1': STATELESS['ts-v1']!,
  'python-v2': () => ({ steps: ['Change the transport. The address then ends in /mcp:'], code: 'mcp.run(transport="streamable-http")', docs: [DOC.py] }),
  'python-v1': () => ({ steps: ['Change the transport. The address then ends in /mcp:'], code: 'mcp.run(transport="streamable-http")', docs: [DOC.py] }),
  fastmcp: () => ({ steps: ['Change the transport. The address then ends in /mcp:'], code: 'mcp.run(transport="http")', docs: [DOC.fastmcp] }),
};

const METADATA: PerProject = {
  'ts-v2': (v) => ({
    steps: ['Serve the metadata, and point the 401 at it. "verifier" is your token check, "oauthMetadata" your sign-in server\'s metadata:'],
    code: `import { getOAuthProtectedResourceMetadataUrl, mcpAuthMetadataRouter, requireBearerAuth } from '@modelcontextprotocol/express';\n\nconst url = new URL('${v.url}');\napp.use(mcpAuthMetadataRouter({ oauthMetadata, resourceServerUrl: url }));\nconst auth = requireBearerAuth({ verifier, resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(url) });\napp.all('${v.path}', auth, handler);`,
    docs: [DOC.ts2],
  }),
  'ts-v1': (v) => ({
    steps: ['Serve the metadata, and point the 401 at it. "verifier" is your token check, "oauthMetadata" your sign-in server\'s metadata:'],
    code: `import { getOAuthProtectedResourceMetadataUrl, mcpAuthMetadataRouter } from '@modelcontextprotocol/sdk/server/auth/router.js';\nimport { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';\n\nconst url = new URL('${v.url}');\napp.use(mcpAuthMetadataRouter({ oauthMetadata, resourceServerUrl: url }));\nconst auth = requireBearerAuth({ verifier, resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(url) });\napp.all('${v.path}', auth, handler);`,
    docs: [DOC.ts1],
  }),
  'python-v2': (v) => pythonAuth(v, 'from mcp.server.mcpserver import MCPServer', 'MCPServer'),
  'python-v1': (v) => pythonAuth(v, 'from mcp.server.fastmcp import FastMCP', 'FastMCP'),
  fastmcp: (v) => ({
    steps: [`Give the public address without ${v.path}. FastMCP adds the path itself:`],
    code: `from fastmcp.server.auth import RemoteAuthProvider\nfrom pydantic import AnyHttpUrl\n\nauth = RemoteAuthProvider(\n    token_verifier=token_verifier,\n    authorization_servers=[AnyHttpUrl("https://<your sign-in server>")],\n    base_url="${v.origin}",\n)\nmcp = FastMCP("my-server", auth=auth)`,
    docs: [DOC.fastmcpAuth],
  }),
};

function pythonAuth(v: Vars, imports: string, cls: string): Omit<Recipe, 'title'> {
  return {
    steps: ['Set resource_server_url to the full address users enter:'],
    code: `${imports}\nfrom mcp.server.auth.settings import AuthSettings\n\nmcp = ${cls}(\n    "my-server",\n    token_verifier=token_verifier,\n    auth=AuthSettings(\n        issuer_url="https://<your sign-in server>",\n        resource_server_url="${v.url}",\n        required_scopes=[],\n    ),\n)`,
    docs: [DOC.pyAuth],
  };
}

const nginx = (v: Vars): Recipe => ({
  title: 'nginx: pass requests through unchanged',
  steps: [
    'Use your own port, and no path or slash after it in proxy_pass. A path there rewrites the address, so /.well-known/ requests reach the wrong place.',
    'proxy_buffering is on by default and holds streamed answers back.',
  ],
  code: `location ${v.path === '/' ? '/' : v.path} {\n    proxy_pass http://127.0.0.1:3000;\n    proxy_http_version 1.1;\n    proxy_buffering off;\n    proxy_read_timeout 3600s;\n    proxy_set_header Host $host;\n}${v.path === '/' ? '' : '\nlocation /.well-known/ {\n    proxy_pass http://127.0.0.1:3000;\n    proxy_set_header Host $host;\n}'}`,
  docs: [DOC.nginx],
});

// ---------------------------------------------------------------- sign-in servers

function registration(i: RecipeInput, v: Vars): Recipe[] {
  switch (i.stack.idp) {
    case 'auth0':
      return [{ title: 'Auth0: let hosts register themselves', steps: ['Settings > Advanced: turn on Dynamic Client Registration (DCR).', 'On your API, set Default Permissions for Third-Party Applications, because clients that register themselves are third-party apps.', 'Promote the connections you sign in with to domain level.'], docs: ['https://auth0.com/docs/get-started/applications/dynamic-client-registration'] }];
    case 'keycloak':
      return [{ title: 'Keycloak: let hosts register themselves', steps: ['Dynamic registration is refused until you allow it: fill in Trusted Hosts under Client Registration Policies.', 'Keycloak’s MCP guide has the exact settings, including the newer client ID metadata documents.'], docs: ['https://www.keycloak.org/securing-apps/mcp-authz-server', 'https://www.keycloak.org/securing-apps/client-registration'] }];
    case 'entra':
      return [
        {
          title: 'Microsoft Entra: it has no dynamic registration',
          steps: [
            ...(v.ranges ? ['Preview option: Entra supports client ID metadata documents for Claude. It needs a special authorization_servers address, see the first link.'] : []),
            `Otherwise register the host by hand: App registrations > your app > Authentication > Add Redirect URI > Web > ${v.redirect}`,
            `Then give users the client ID and secret to enter in ${v.hostName}.`,
          ],
          docs: ['https://learn.microsoft.com/en-us/entra/agent-id/client-id-metadata-documents', 'https://learn.microsoft.com/en-us/entra/agent-id/secure-mcp-server-with-entra-id'],
        },
      ];
    case 'workos':
      return [{ title: 'WorkOS AuthKit: let hosts register themselves', steps: ['Connect > Configuration: turn on Client ID Metadata Document. It is off by default.', 'Turn on Dynamic Client Registration too, for hosts that need it.'], docs: ['https://workos.com/docs/authkit/mcp'] }];
    case 'clerk':
      return [{ title: 'Clerk: let hosts register themselves', steps: ['OAuth applications > Settings > Client onboarding: turn on Publish CIMD support, with Client admission set to "Any compatible CIMD client".', 'Or turn on Publish DCR support.'], docs: ['https://clerk.com/docs/guides/configure/auth-strategies/oauth/client-id-metadata-documents'] }];
    default:
      return [];
  }
}

/** How to get a client ID, for a sign-in server where the host cannot register itself. */
function typedClient(i: RecipeInput, v: Vars): Recipe[] {
  const { where } = HOSTS[i.report.host].typedClient ?? { where: '' };
  const enter = (what: string) => `In ${v.hostName}, enter ${what} ${where}.`;
  const port =
    i.report.host === 'claude-code'
      ? 'You can choose the port in the callback. Allow the same one that you pass as --callback-port.'
      : 'The port in the callback changes with every sign-in, unless you set one with mcp_oauth_callback_port in config.toml. Allow any port, or that one.';
  const recipe = (name: string, steps: string[], docs: string[]): Recipe => ({
    title: `${name}: create a client for ${v.hostName}`,
    steps: [...steps, ...(v.redirect.includes('{callback_id}') ? [`${v.hostName} shows the exact callback on your server's page. It has the form below, with an ID of its own for each server.`] : []), ...(v.anyPort ? [port] : [])],
    code: v.redirect,
    docs,
  });
  switch (i.stack.idp) {
    case 'salesforce':
      return [
        recipe(
          'Salesforce',
          [
            'In Setup, create an External Client App with OAuth turned on. Give it the callback below and the scopes mcp_api and refresh_token.',
            'Settings > OAuth Settings > Security: tick "Issue JSON Web Token (JWT)-based access tokens for named users". Without it, sign-in works and then every request is refused.',
            'If you want to connect without a secret, untick "Require secret for Web Server Flow" and "Require secret for Refresh Token Flow".',
            enter('the Consumer Key as the client ID, and the Consumer Secret unless you turned it off,'),
          ],
          [DOCS.salesforceApp],
        ),
      ];
    case 'google':
      return [
        recipe(
          'Google',
          [
            'Google Cloud console > Clients: create a client of the type "Web application", and add the callback below under "Authorized redirect URIs".',
            enter('both the client ID and the client secret'),
            'Google gives a refresh token only to a client that asks with access_type=offline, which hosts are not known to do. Without one, people have to sign in again when the token expires.',
          ],
          ['https://console.cloud.google.com/auth/clients', 'https://developers.google.com/identity/protocols/oauth2/web-server'],
        ),
      ];
    case 'github':
      return [
        recipe(
          'GitHub',
          [
            ...(i.report.host === 'claude' ? ["For GitHub's own MCP server at https://api.githubcopilot.com/mcp/ you need none of this: Claude has a client there. Its other addresses do need it."] : []),
            'Settings > Developer settings: register a GitHub App or an OAuth app, with the callback below.',
            'Generate a client secret for it. GitHub gives no token without one.',
            enter('both the client ID and the client secret'),
          ],
          ['https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps', ...(i.report.host === 'claude' ? [DOCS.claudeAddUnlisted] : [])],
        ),
      ];
    case 'entra':
      return [
        recipe(
          'Microsoft Entra',
          [
            `Use two app registrations. The one for your MCP server: Expose an API > set the Application ID URI to ${v.url} and add a scope. With one registration for both, sign-in works but refreshing can fail (AADSTS90009).`,
            'The one for the host: Authentication > Add Redirect URI, with the callback below. Choose "Web" if you will enter a client secret, or "Mobile and desktop applications" if not. "Single-page application" never works. Use one platform only.',
            'API permissions: add the scope of the first app, and grant admin consent if your tenant asks for it.',
            `In your resource metadata, list the full scope in "scopes_supported": "${v.url}/<scope name>". Resource and scope must belong to the same app.`,
            enter('the Application (client) ID, and the secret\'s "Value" if you chose "Web",'),
          ],
          [DOCS.entraMcp, DOCS.entraRedirect],
        ),
        ...(v.ranges
          ? [{ title: 'Microsoft Entra: or let Claude identify itself (preview)', steps: ['Entra supports client ID metadata documents for Claude. It needs a special authorization_servers address, see the link.'], docs: ['https://learn.microsoft.com/en-us/entra/agent-id/client-id-metadata-documents'] }]
          : []),
      ];
    default:
      return [
        recipe(
          'Your sign-in server',
          [
            'Create a client there with the callback below. It needs the grant types "authorization code", with PKCE (S256), and "refresh token".',
            enter('its client ID, and its secret if it has one,'),
          ],
          i.finding.docs ?? [],
        ),
        ...(i.stack.idp
          ? registration(i, v)
          : [{ title: 'Or, if you run the sign-in server: let hosts register themselves', steps: ['Support client ID metadata documents or dynamic client registration there. Then nobody needs a client ID.'], docs: [DOCS.claudeAuth, DOCS.rfc7591] }]),
      ];
  }
}

const CALLBACK_SETTING: Partial<Record<NonNullable<Stack['idp']>, string>> = {
  auth0: 'Auth0: Applications > your app > Settings > Allowed Callback URLs.',
  entra: 'Entra: App registrations > your app > Authentication > Add Redirect URI. Choose "Web" if you enter a client secret, "Mobile and desktop applications" if not.',
  google: 'Google Cloud console > Clients > your client > Authorized redirect URIs.',
  github: 'GitHub: Settings > Developer settings > your app > callback URL.',
  salesforce: 'Salesforce: Setup > your External Client App > OAuth settings > Callback URL.',
};

function redirect(i: RecipeInput, v: Vars): Recipe[] {
  const perServer = v.redirect.includes('{callback_id}');
  const add = (i.stack.idp && CALLBACK_SETTING[i.stack.idp]) ?? 'On your sign-in server, add it to the allowed redirect URIs (callback addresses), for this client or for all clients.';
  const copy = perServer
    ? `Copy the exact address from your server's page in ${v.hostName}. It has this form, with an ID of its own for each server.`
    : `Copy it exactly. Most sign-in servers compare the whole address.${v.anyPort ? ' The port changes with every sign-in, so allow any port.' : ''}`;
  return [{ title: `Allow ${v.hostName}'s callback address`, steps: [add, copy], code: v.redirect, docs: [] }];
}

function refresh(i: RecipeInput): Recipe[] {
  const docs: Partial<Record<NonNullable<Stack['idp']>, [string, string]>> = {
    auth0: ['Auth0: turn on Allow Offline Access on your API.', 'https://auth0.com/docs/secure/tokens/refresh-tokens/get-refresh-tokens'],
    keycloak: ['Keycloak: keep offline_access as an optional client scope, and give users the offline_access realm role.', 'https://www.keycloak.org/docs/latest/server_admin/index.html'],
    entra: ['Entra issues a refresh token only when offline_access is requested.', 'https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc'],
    workos: ['AuthKit issues a refresh token when offline_access is requested.', 'https://workos.com/docs/authkit/mcp'],
  };
  if (i.stack.idp === 'google') {
    return [
      {
        title: 'Google: refresh tokens need access_type=offline',
        steps: ['Google issues one only if the sign-in request has access_type=offline. This check does not send it, and no host documents that it does. If people have to sign in again every hour, put a sign-in server of your own in between that asks Google for one.'],
        docs: ['https://developers.google.com/identity/protocols/oauth2/web-server#offline'],
      },
    ];
  }
  const d = i.stack.idp && docs[i.stack.idp];
  if (!d) return [];
  return [{ title: 'Get refresh tokens issued', steps: [d[0], 'Hosts ask for offline_access only if it is in scopes_supported in the sign-in server’s metadata, so check that it is listed there.'], docs: [d[1]] }];
}

// ---------------------------------------------------------------- lookup

function perProject(table: PerProject, title: string, i: RecipeInput, v: Vars): Recipe[] {
  return i.stack.projects.flatMap((p) => {
    const r = table[p.kind]?.(v);
    return r ? [{ title: `${PROJECT_NAME[p.kind]}: ${title}`, ...r }] : [];
  });
}

/** URLs allow characters in a hostname that would end a string or a command in the code below. */
const safeHost = (u: URL) => (/^([\w.-]+|\[[\da-f:.]+\])$/i.test(u.hostname) ? u.hostname : '<your hostname>');
const safePath = (u: URL) => u.pathname.replace(/['();$`]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** For a server, or a sign-in server, that Claude cannot reach because of its port. */
function port443(i: RecipeInput): Recipe[] {
  const at = new URL(i.finding.address ?? i.report.url);
  const old = at.port || '8443';
  const name = safeHost(at);
  return [
    {
      title: `Serve ${name} on port 443`,
      steps: [
        `If a router forwards port ${old} to your server, forward port 443 to it instead.`,
        `If something else already uses port 443, let it pass requests for ${name} on. For nginx, use the block below with your own certificate paths.`,
        'Then take the port out of the address you enter, and out of "resource", "authorization_servers", "issuer" and the endpoints in your metadata.',
      ],
      code: `server {\n    listen 443 ssl;\n    server_name ${name};\n    ssl_certificate /path/to/fullchain.pem;\n    ssl_certificate_key /path/to/privkey.pem;\n    location / {\n        proxy_pass https://127.0.0.1:${old};\n        proxy_http_version 1.1;\n        proxy_buffering off;\n        proxy_read_timeout 3600s;\n        proxy_set_header Host $host;\n    }\n}`,
      docs: ['https://claude.com/docs/connectors/custom/add-unlisted', DOC.nginx],
      serverNames: at.hostname === new URL(i.report.url).hostname ? [] : [name],
    },
  ];
}

const cloudMessage = (v: Vars): Recipe => ({
  title: 'Ask your hosting provider to stop filtering these addresses',
  steps: ['First check your own firewall. If it is not the cause, send your provider this:'],
  code: `Connections to ${v.host} from Google Cloud (AS396982) are dropped before they reach my server. The same connections work from other networks. Please check your network filtering and DDoS protection, and allow ${(v.ranges ?? []).join(' and ') || 'these connections'}.`,
  docs: ['https://platform.claude.com/docs/en/api/ip-addresses'],
});

export function recipesFor(i: RecipeInput): Recipe[] {
  const host = HOSTS[i.report.host];
  if (i.finding.endpoint) return [{ title: 'Use the address of the MCP server', steps: [i.finding.fix!], docs: i.finding.docs ?? [], quotesFinding: true }];
  const u = new URL(i.report.url);
  const origin = `${u.protocol}//${safeHost(u)}${u.port && `:${u.port}`}`;
  const v: Vars = {
    host: safeHost(u),
    origin,
    path: safePath(u),
    url: origin + safePath(u),
    ranges: host.id === 'claude' ? ANTHROPIC_EGRESS.split(' and ') : undefined,
    rangesUrl: host.egressUrl,
    redirect: i.report.facts?.redirectUri ?? concreteRedirect(host.redirectUris[0]),
    anyPort: host.redirectUris[0].includes('{port}'),
    hostName: host.short,
  };
  const project = (t: PerProject, title: string) => perProject(t, title, i, v);
  const viaNginx = i.stack.edge === 'nginx' ? [nginx(v)] : [];
  const by: Partial<Record<Cause, () => Recipe[]>> = {
    port: () => port443(i),
    'ua-blocked': () => firewall(i, v),
    'bot-challenge': () => botCheck(i, v),
    blocked: () => firewall(i, v),
    'blocked-after-sign-in': () => firewall(i, v),
    'cloud-blocked': () => [cloudMessage(v)],
    'host-check': () => project(HOST_CHECK, 'accept your public hostname'),
    'modern-only': () =>
      i.stack.projects.some((p) => p.kind === 'ts-v2')
        ? [{ title: `${PROJECT_NAME['ts-v2']}: answer older clients too`, steps: ["createMcpHandler does this by default. Remove { legacy: 'reject' } from its options."], docs: [DOC.ts2Legacy] }]
        : [],
    // The older SDKs refuse 2026-07-28 by themselves, and hosts then use initialize.
    'modern-broken': () =>
      i.stack.projects
        .filter((p) => p.kind === 'ts-v1' || p.kind === 'python-v1')
        .map((p) => ({ title: `${PROJECT_NAME[p.kind]}: leave server/discover to the SDK`, steps: ['This SDK version does not speak 2026-07-28. Remove your own answer to server/discover. The SDK then refuses it, and hosts go on with initialize.'], docs: [DOC.ts2Legacy] })),
    'legacy-sse': () => project(STREAMABLE, 'serve Streamable HTTP'),
    'sse-endpoint': () => project(STREAMABLE, 'serve Streamable HTTP'),
    'reply-unreadable': () => viaNginx,
    'tools-hang': () => [...viaNginx, ...project(STATELESS, 'answer without sessions')],
    'tools-error': () => project(STATELESS, 'answer without sessions'),
    'no-challenge': () => project(METADATA, 'publish the sign-in metadata'),
    'resource-metadata': () => [...project(METADATA, 'publish the sign-in metadata'), ...viaNginx],
    'resource-mismatch': () => project(METADATA, 'use the address users enter'),
    'no-registration': () => registration(i, v),
    'needs-client-id': () => typedClient(i, v),
    'registration-error': () => registration(i, v),
    'redirect-refused': () => redirect(i, v),
    'token-form': () =>
      i.stack.projects.some((p) => p.kind.startsWith('ts-'))
        ? [{ title: 'Express: read form-encoded requests', steps: ['Add this before your /token route:'], code: 'app.use(express.urlencoded({ extended: false }));', docs: ['https://expressjs.com/en/api.html#express.urlencoded'] }]
        : [],
    'no-refresh': () => refresh(i),
  };
  const onWordPress = i.stack.wordpress ? wordpress(i, v) : [];
  if (onWordPress.length) return onWordPress;
  const own = selfHosted(i, v);
  if (own.length) return own;
  const specific = (i.finding.cause && by[i.finding.cause]?.()) || [];
  if (specific.length) return specific;
  const local = privateAddress(i, v);
  if (local.length) return local;
  return [{ title: 'What to change', steps: [i.finding.fix || i.finding.why || i.finding.summary], docs: i.finding.docs ?? [], quotesFinding: true }];
}
