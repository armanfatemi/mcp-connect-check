import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { botChallenge, request, type HttpResult } from '../src/check/http.ts';

test('a 421 is always read, even when its headers and body arrive separately', async () => {
  // As uvicorn does. fetch retries a 421 by itself, and can lose the request body while doing so.
  const server = net.createServer((s) => {
    s.on('error', () => {});
    s.on('data', (d) => {
      if (d.toString().includes('HTTP/1.1')) {
        s.write('HTTP/1.1 421 Misdirected Request\r\ncontent-length: 19\r\n\r\n');
        setTimeout(() => s.write('Misdirected Request'), 1);
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/`;
  const seen = new Map<string, number>();
  for (let i = 0; i < 100; i++) {
    const r = await request(url, { method: 'POST', body: '{"a":1}', headers: { 'content-type': 'application/json' }, timeoutMs: 2000 });
    const k = `${r.status} ${r.error?.message ?? r.text}`;
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  server.close();
  assert.deepEqual([...seen], [['421 Misdirected Request', 100]]);
});

test('bot-check pages are recognised, ordinary answers are not', () => {
  const answer = (status: number, headers: Record<string, string>, text = ''): HttpResult => {
    const h = new Headers(headers);
    return { ok: true, status, headers: h, contentType: h.get('content-type') ?? '', text, ms: 1 };
  };
  const page = (title: string, body = '') => answer(200, { 'content-type': 'text/html' }, `<html><head><title>${title}</title></head><body>${body}</body></html>`);
  assert.equal(botChallenge(answer(403, { 'cf-mitigated': 'challenge', 'content-type': 'text/html' })), 'cloudflare');
  assert.equal(botChallenge(answer(405, { 'x-amzn-waf-action': 'captcha' })), 'aws');
  assert.equal(botChallenge(answer(202, { 'x-amzn-waf-action': 'challenge' })), 'aws');
  assert.equal(botChallenge(page('Bot Verification', '<form id="lsrecaptcha-form" action="/.lsrecap/recaptcha?">')), 'litespeed');
  assert.equal(botChallenge(page('Bot Verification')), 'other');
  assert.equal(botChallenge(page('Are you human?')), 'other');
  for (const t of ['Sign in', '403 Forbidden', 'Robot parts shop', 'Human resources', 'Email verification']) assert.equal(botChallenge(page(t, 'protected by reCAPTCHA')), undefined, t);
  assert.equal(botChallenge(answer(200, { 'content-type': 'application/json' }, '{"text":"<title>captcha</title>"}')), undefined);
});
