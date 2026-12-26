import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import app, { Billing } from '../worker.js';

const origin = 'https://banking.test';
const session = 'local-session';
const hash = async value => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))).toString('base64url');
test('web dashboard and private API require unlock, writes require PIN, Social RPC is exempt, freeze still wins', async () => {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync('migrations').sort()) db.exec(readFileSync('migrations/' + file, 'utf8'));
  for (const id of ['u', 'recipient']) {
    db.prepare('INSERT INTO users (id, created_at, updated_at) VALUES (?, 0, 0)').run(id);
    db.prepare('INSERT INTO accounts (user_id, balance, updated_at) VALUES (?, 10000, 0)').run(id);
  }
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(await hash(session), 'u', Date.now() + 24 * 60 * 60 * 1000, Date.now());
  const adapt = sql => ({ bind(...args) { return {
    first: async () => db.prepare(sql).get(...args),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({meta: db.prepare(sql).run(...args)}),
  }; } });
  const env = {
    SOUTHBAG_PIN_REQUIRED: 'true', IDENTITY_INTERNAL_SECRET: 'unit-only', IDENTITY_ORIGIN: 'https://identity.test',
    ASSETS: { fetch: async () => new Response('dashboard') },
    DB: { prepare: adapt, batch: calls => Promise.all(calls.map(c=>c.run())) },
  };
  const ctx = { waitUntil() {} };
  const used = [];
  let frozen = false;
  let down = false;
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (url === 'https://identity.southbag.cc/api/auth/oauth2/userinfo') return Response.json({ sub: 'u' });
    if (new URL(url).pathname !== '/api/internal/banking-pin') return Response.json({ frozen });
    if (down) return new Response('', {status:502});
    const { userId, pin } = JSON.parse(options.body);
    assert.equal(userId, 'u');
    used.push(pin);
    return Response.json({status: pin === '0' ? 'verified' : pin === undefined ? 'required' : 'invalid'});
  };
  try {
    let cookie = 'southbag_session=' + session;
    const req = (path, options={}) => app.fetch(new Request(origin + path, { ...options, headers: { cookie, origin, ...options.headers } }), env, ctx);
    const write = (path, pin, extra = {}) => req(path, { method:'POST', body: JSON.stringify({amount:10, kind:'deposit', action:'overview'}), headers: {'content-type':'application/json', ...(pin === undefined ? {} : {'x-southbag-pin':pin}), ...extra} });
    assert.match((await req('/real.html')).headers.get('location'), /\/auth\/pin\?/);
    assert.equal((await req('/api/account')).status, 403);
    assert.equal((await write('/api/account')).status, 403);
    const denied = await req('/auth/pin', {method:'POST', headers: {origin:'https://elsewhere.test'}, body: new URLSearchParams({pin:'0'})});
    assert.equal(denied.status, 403);
    const unlock = await req('/auth/pin', {method:'POST', body: new URLSearchParams({pin:'0'})});
    assert.equal(unlock.status, 302);
    cookie += '; ' + unlock.headers.get('set-cookie').split(';')[0];
    assert.equal(await (await req('/real.html')).text(), 'dashboard');
    assert.equal((await write('/api/account')).status, 403);
    assert.equal((await write('/api/economy', '7')).status, 403);
    assert.equal((await write('/api/account', '0')).status, 200);
    down = true;
    assert.equal((await write('/api/account', '0')).status, 503);
    down = false;
    frozen = true;
    assert.equal((await write('/api/account', '0')).status, 423);
    frozen = false;
    const before = used.length;
    const billing = new Billing(); billing.env = env; billing.ctx = ctx;
    assert.equal((await billing.transfer({ from: {userId:'u'}, to: {userId:'recipient'}, amount:5 })).ok, true);
    assert.equal(used.length, before, 'Social RPC must not check a PIN');
  } finally { globalThis.fetch = oldFetch; }
});
