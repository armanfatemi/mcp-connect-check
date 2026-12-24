// Run the WordPress recipes against real WordPress sites: each case must fail
// the check before the recipe and get further after it. Needs Docker and
// openssl. Downloads WordPress, MariaDB and nginx images and three plugins.
// Everything it creates is named mcc-wp-verify*, listens on 127.0.0.1 only,
// and is removed at the end.
// Usage: node scripts/verify-wordpress.ts
import { execFile, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { runCheck, type Report, type StepId } from '../src/check/run.ts';
import { recipesFor } from '../src/fix/recipes.ts';
import { detectStack } from '../src/fix/stack.ts';

// Plugins offer sign-in and application passwords only over HTTPS. Node reads
// extra certificates when it starts, so start again once there is one.
const tls = process.env.MCC_WP_TLS;
if (!tls) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'mcc-wp-verify-'));
  spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`], { stdio: 'ignore' });
  const { status } = spawnSync(process.execPath, process.argv.slice(1), { stdio: 'inherit', env: { ...process.env, MCC_WP_TLS: dir, NODE_EXTRA_CA_CERTS: `${dir}/cert.pem` } });
  await rm(dir, { recursive: true });
  process.exit(status ?? 1);
}

const P = 'mcc-wp-verify';
const run = promisify(execFile);
const docker = async (...a: string[]) => (await run('docker', a, { maxBuffer: 1e8 })).stdout.trim();
const wp = (...a: string[]) => docker('exec', `${P}-cli`, 'wp', ...a);
const APACHE = 'https://localhost:18543';
const NGINX = 'https://localhost:18544';
const ROYAL = '/wp-json/royal-mcp/v1/mcp';
const ADAPTER = '/wp-json/mcp/mcp-adapter-default-server';

const WP_RULES = '\nRewriteEngine On\nRewriteBase /\nRewriteRule ^index\\.php$ - [L]\nRewriteCond %{REQUEST_FILENAME} !-f\nRewriteCond %{REQUEST_FILENAME} !-d\nRewriteRule . /index.php [L]\n';
const AUTH_RULE = '\nRewriteEngine On\nRewriteRule .* - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization}]\n';
const GOOD = AUTH_RULE + WP_RULES;
const FASTCGI = 'include fastcgi_params; fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;';

async function put(file: string, text: string): Promise<void> {
  const tmp = path.join(tls!, 'put');
  await writeFile(tmp, text);
  await docker('cp', '-q', tmp, `${P}-apache:/var/www/html/${file}`);
}

/** The REST API lockdown from the WordPress handbook, with room for the recipe's line. */
const lockdown = (first = '') => `<?php
add_filter( 'rest_authentication_errors', function ( $result ) {
${first}
	if ( true === $result || is_wp_error( $result ) ) return $result;
	if ( ! is_user_logged_in() ) return new WP_Error( 'rest_not_logged_in', __( 'You are not currently logged in.' ), array( 'status' => 401 ) );
	return $result;
} );`;

const nginxConf = (extra = '') => `server {
  listen 443 ssl; server_name localhost; ssl_certificate /tls/cert.pem; ssl_certificate_key /tls/key.pem;
  root /var/www/html; index index.php;
  location / { try_files $uri $uri/ /index.php?$args; }
  location ~ /\\. { deny all; }
  ${extra}
  location ~ \\.php$ { ${FASTCGI} fastcgi_pass ${P}-fpm:9000; }
}`;
async function nginx(conf: string): Promise<void> {
  await writeFile(path.join(tls!, 'nginx.conf'), conf);
  await docker('exec', `${P}-nginx`, 'sh', '-c', 'cp /tls/nginx.conf /etc/nginx/conf.d/default.conf && nginx -s reload');
  await new Promise((r) => setTimeout(r, 1000));
}

/** Log in to the test site and approve, as a person would. Never leaves this machine. */
function signIn() {
  const jar = new Map<string, string>();
  const attr = (tag: string, name: string) => (new RegExp(`\\b${name}=["']([^"']*)`).exec(tag)?.[1] ?? '').replaceAll('&amp;', '&').replaceAll('&#038;', '&');
  const go = async (url: string, body?: URLSearchParams): Promise<{ url: string; html: string }> => {
    for (let i = 0; i < 12; i++) {
      if (new URL(url).hostname !== 'localhost') break;
      const headers = { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), origin: new URL(url).origin };
      const r = await fetch(url, { method: body ? 'POST' : 'GET', body, headers, redirect: 'manual' });
      for (const c of r.headers.getSetCookie()) jar.set(c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1).split(';')[0]);
      const next = r.headers.get('location');
      if (!next) return { url, html: await r.text() };
      url = new URL(next, url).toString();
      body = undefined;
    }
    return { url, html: '' };
  };
  const open = async (url: string) => {
    let page = await go(url);
    if (page.url.includes('wp-login.php')) page = await go(page.url, new URLSearchParams({ log: 'admin', pwd: 'pw', testcookie: '1', redirect_to: new URL(page.url).searchParams.get('redirect_to') ?? url }));
    const form = [...page.html.matchAll(/<form[\s\S]*?<\/form>/g)].map((m) => m[0]).find((f) => /approve|authori[sz]e|allow/i.test(f));
    if (!form) return;
    const body = new URLSearchParams();
    for (const [t] of form.matchAll(/<input[^>]*>/g)) if (attr(t, 'name') && (!/checkbox|radio|submit/.test(attr(t, 'type')) || /checked/.test(t))) body.append(attr(t, 'name'), attr(t, 'value'));
    const button = [...form.matchAll(/<(?:button|input)[^>]*type=["']submit["'][^>]*>/g)].map((m) => m[0]).find((t) => !/deny|cancel/i.test(t));
    if (button && attr(button, 'name')) body.append(attr(button, 'name'), attr(button, 'value'));
    await go(new URL(attr(form, 'action') || page.url, page.url).toString(), body);
  };
  return { timeoutMs: 8000, open, paste: async () => '' };
}

let failed = 0;
const check = async (url: string) => {
  // Plugins limit registrations per hour; the counters are transients.
  await wp('transient', 'delete', '--all');
  return runCheck(url, { allowLocal: true, timeoutMs: 10000, login: signIn() });
};

/** The finding at `step` must come with a WordPress recipe. Returns its code. */
async function before(name: string, r: Report, step: StepId, recipe: RegExp): Promise<string> {
  const finding = r.findings.find((f) => f.step === step && f.status !== 'pass');
  const got = finding && recipesFor({ finding, report: r, stack: await detectStack(r, tls!) })[0];
  const ok = !!got && recipe.test(got.title);
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}\n       before: ${step}: ${finding?.summary.slice(0, 110) ?? 'no problem'}\n       recipe: ${got?.title}`);
  return got?.code ?? '';
}
function after(r: Report): void {
  const ok = r.verdict === 'pass';
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}   after: ${ok ? 'signed in and listed the tools' : `${r.findings.at(-1)!.step}: ${r.findings.at(-1)!.summary}`}`);
}

async function start(): Promise<void> {
  await docker('network', 'create', P);
  const db = ['WORDPRESS_DB_HOST=db', 'WORDPRESS_DB_USER=root', 'WORDPRESS_DB_PASSWORD=pw', 'WORDPRESS_DB_NAME=wp'].flatMap((e) => ['-e', e]);
  const up = (name: string, ...a: string[]) => docker('run', '-d', '--name', `${P}-${name}`, '--network', P, '-v', `${tls}:/tls:ro`, ...a);
  const site = ['-v', `${P}:/var/www/html`];
  await writeFile(path.join(tls!, 'apache.conf'), `<VirtualHost *:443>\nDocumentRoot /var/www/html\nSSLEngine on\nSSLCertificateFile /tls/cert.pem\nSSLCertificateKeyFile /tls/key.pem\n<FilesMatch "\\.php$">\nSetHandler "proxy:fcgi://${P}-fpm:9000"\n</FilesMatch>\n</VirtualHost>\n`);
  await writeFile(path.join(tls!, 'nginx.conf'), nginxConf());
  await Promise.all([
    up('db', '--network-alias', 'db', '--tmpfs', '/var/lib/mysql', '-e', 'MARIADB_ROOT_PASSWORD=pw', '-e', 'MARIADB_DATABASE=wp', 'mariadb:11'),
    up('fpm', ...db, ...site, '--entrypoint', 'sh', 'wordpress:fpm', '-c', 'echo opcache.enable=0 > /usr/local/etc/php/conf.d/zz.ini; exec docker-entrypoint.sh php-fpm'),
    up('cli', ...db, ...site, '--user', '33:33', '--entrypoint', 'sleep', 'wordpress:cli', 'infinity'),
  ]);
  for (let i = 0; ; i++) {
    try {
      await wp('core', 'install', `--url=${APACHE}`, '--title=t', '--admin_user=admin', '--admin_password=pw', '--admin_email=admin@example.com', '--skip-email');
      break;
    } catch (e) {
      if (i > 60) throw e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  await Promise.all([
    up('apache', ...site, '-p', '127.0.0.1:18543:443', '--entrypoint', 'sh', 'wordpress:apache', '-c', 'a2enmod -q ssl proxy_fcgi; cp /tls/apache.conf /etc/apache2/sites-enabled/ssl.conf; exec apache2-foreground'),
    up('nginx', ...site, '-p', '127.0.0.1:18544:443', '--entrypoint', 'sh', 'nginx:alpine', '-c', 'cp /tls/nginx.conf /etc/nginx/conf.d/default.conf; exec nginx -g "daemon off;"'),
    wp('plugin', 'install', 'royal-mcp', ...['WordPress/mcp-adapter', 'soflyy/agent-connector-for-wp'].map((r) => `https://github.com/${r}/releases/latest/download/${r.split('/')[1]}.zip`)),
  ]);
  await docker('exec', `${P}-cli`, 'mkdir', '-p', '/var/www/html/wp-content/mu-plugins');
  await wp('rewrite', 'structure', '/%postname%/');
  await wp('plugin', 'activate', 'royal-mcp');
}

async function cases(): Promise<void> {
  const royal = APACHE + ROYAL;

  await put('.htaccess', WP_RULES);
  let code = await before('Apache with PHP-FPM drops the Authorization header', await check(royal), 'initialize', /Authorization header/);
  await put('.htaccess', code + WP_RULES);
  after(await check(royal));

  for (const [rule, fix] of [
    ['RedirectMatch 403 "/\\..*"', (c: string) => /^RedirectMatch .*$/m.exec(c)![0]],
    ['RewriteEngine On\nRewriteRule (^|/)\\. - [F]', (c: string) => `${c.slice(c.indexOf('RewriteEngine'))}\nRewriteRule (^|/)\\. - [F]`],
  ] as const) {
    await put('.htaccess', rule + GOOD);
    code = await before(`Apache hides files starting with a dot: ${rule.split('\n').at(-1)}`, await check(royal), 'auth.server', /open \/\.well-known/);
    await put('.htaccess', fix(code) + GOOD);
    after(await check(royal));
  }
  await put('.htaccess', GOOD);

  // The site's own address has to match, or WordPress sends the browser to the other port.
  for (const o of ['home', 'siteurl']) await wp('option', 'update', o, NGINX);
  code = await before('nginx hides files starting with a dot', await check(NGINX + ROYAL), 'auth.server', /nginx/);
  await nginx(nginxConf(code));
  after(await check(NGINX + ROYAL));
  for (const o of ['home', 'siteurl']) await wp('option', 'update', o, APACHE);

  await wp('rewrite', 'structure', '');
  await before('plain permalinks', await check(royal), 'transport', /permalinks/);
  await wp('rewrite', 'structure', '/%postname%/');
  after(await check(royal));

  await before('no plugin at this address', await check(`${APACHE}/wp-json/nothing/v1/mcp`), 'transport', /nothing is registered/);

  await put('wp-content/mu-plugins/lock.php', lockdown());
  code = await before('the REST API is for logged-in users only', await check(royal), 'auth.challenge', /logged-in users only/);
  await put('wp-content/mu-plugins/lock.php', lockdown(code));
  after(await check(royal));
  const users = await (await fetch(`${APACHE}/wp-json/wp/v2/users?x=/royal-mcp/`)).text();
  if (!users.includes('rest_not_logged_in')) failed++;
  console.log(`${users.includes('rest_not_logged_in') ? 'ok  ' : 'FAIL'}   the rest of the REST API is still closed`);
  await put('wp-content/mu-plugins/lock.php', '<?php');

  await wp('plugin', 'deactivate', '--all');
  await wp('plugin', 'activate', 'mcp-adapter');
  code = await before('the official MCP Adapter has no OAuth', await check(APACHE + ADAPTER), 'auth.resource', /add a way to sign in/);
  const password = await wp('user', 'application-password', 'create', 'admin', 'verify', '--porcelain');
  const authorization = (await run('sh', ['-c', code.replace('<user>:<application password>', `admin:${password}`)])).stdout.trim();
  const params = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'verify', version: '1' } };
  const r = await fetch(APACHE + ADAPTER, { method: 'POST', headers: { authorization, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params }) });
  if (r.status !== 200) failed++;
  console.log(`${r.status === 200 ? 'ok  ' : 'FAIL'}   after: initialize with an application password: HTTP ${r.status}`);
  await wp('plugin', 'activate', 'agent-connector-for-wp');
  after(await check(APACHE + ADAPTER));
}

async function clean(): Promise<void> {
  const mine = ['db', 'fpm', 'cli', 'apache', 'nginx'].map((n) => `${P}-${n}`);
  await docker('rm', '-f', '-v', ...mine).catch(() => {});
  await docker('volume', 'rm', '-f', P).catch(() => {});
  await docker('network', 'rm', P).catch(() => {});
}

await clean();
try {
  await start();
  await cases();
} finally {
  await clean();
}
console.log(failed ? `\n${failed} failed` : '\nAll WordPress recipes work.');
process.exitCode = failed ? 1 : 0;
