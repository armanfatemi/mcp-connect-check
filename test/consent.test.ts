import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formActionBlocks, policiesOf } from '../src/consent.ts';

const blocked = (policy: string, target = 'https://claude.ai/api/mcp/auth_callback', self = 'https://mcp.example.com') => formActionBlocks(policiesOf(policy, ''), new URL(target), self) !== undefined;

test('form-action is matched as browsers match it after a redirect', () => {
  for (const p of ["form-action 'self'", "form-action 'none'", 'form-action', "Form-Action 'self'", 'form-action https://claude.ai.evil.com', 'form-action *.claude.ai', 'form-action https://claude.ai:8443', "form-action *, form-action 'self'"]) assert.ok(blocked(p), p);
  // No fallback to default-src; the first of two equal directives counts; paths do not count after a redirect.
  for (const p of ['', "default-src 'none'", 'form-action https://claude.ai', 'form-action claude.ai', 'form-action https:', 'form-action *', 'form-action https://*.claude.ai https://claude.ai/other/path', 'form-action https://claude.ai:443', "form-action claude.ai; form-action 'none'"]) assert.ok(!blocked(p), p);
});

test('loopback and app callbacks', () => {
  assert.ok(blocked("form-action 'self'", 'http://localhost:3118/callback'));
  assert.ok(!blocked('form-action http://localhost:*', 'http://localhost:3118/callback'));
  assert.ok(blocked('form-action localhost:*', 'http://localhost:3118/callback'), 'without a scheme, an https page allows https only');
  assert.ok(!blocked('form-action cursor:', 'cursor://anysphere.cursor-mcp/oauth/callback'));
  assert.ok(blocked('form-action *', 'cursor://anysphere.cursor-mcp/oauth/callback'));
});

test('a policy in a meta tag counts too', () => {
  assert.deepEqual(policiesOf(null, `<meta http-equiv="Content-Security-Policy" content="form-action 'self'"><meta name="x" content="y">`), ["form-action 'self'"]);
});
