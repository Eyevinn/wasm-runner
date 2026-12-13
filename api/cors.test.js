import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { parseAllowedOrigins } from './cors.js';

const CORE = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];

async function mkApp(corsAllowedOrigins) {
  const dir = mkdtempSync(path.join(tmpdir(), 'wasm-runner-cors-'));
  const binDir = path.join(dir, 'bin');
  mkdirSync(binDir);
  const wasmPath = path.join(dir, 'main.wasm');
  writeFileSync(wasmPath, Buffer.from(CORE));
  const stub = path.join(binDir, 'wasmedge');
  writeFileSync(stub, '#!/bin/sh\ncat >/dev/null\nprintf "hello"\n');
  chmodSync(stub, 0o755);
  const app = buildApp({ binDir, wasmPath, logger: false, corsAllowedOrigins });
  await app.ready();
  return app;
}

const A = 'https://a.example.com';
const B = 'https://b.example.com';

test('default: any origin gets ACAO * and no credentials header, same status and body', async () => {
  const app = await mkApp(undefined);
  for (const origin of [A, B]) {
    const get = await app.inject({
      method: 'GET',
      url: '/',
      headers: { origin },
    });
    assert.equal(get.statusCode, 200);
    assert.equal(get.body, 'hello');
    assert.equal(get.headers['access-control-allow-origin'], '*');
    assert.equal(get.headers['access-control-allow-credentials'], undefined);

    const post = await app.inject({
      method: 'POST',
      url: '/',
      headers: { origin, 'content-type': 'text/plain' },
      payload: 'x',
    });
    assert.equal(post.statusCode, 200);
    assert.equal(post.body, 'hello');
    assert.equal(post.headers['access-control-allow-origin'], '*');
    assert.equal(post.headers['access-control-allow-credentials'], undefined);

    const pre = await app.inject({
      method: 'OPTIONS',
      url: '/',
      headers: { origin, 'access-control-request-method': 'POST' },
    });
    assert.equal(pre.statusCode, 204);
    assert.equal(pre.headers['access-control-allow-origin'], '*');
    assert.equal(pre.headers['access-control-allow-credentials'], undefined);
  }
  await app.close();
});

test('allow-list: listed origin gets headers on GET, POST and preflight', async () => {
  const app = await mkApp([A]);
  const get = await app.inject({
    method: 'GET',
    url: '/',
    headers: { origin: A },
  });
  assert.equal(get.statusCode, 200);
  assert.equal(get.body, 'hello');
  assert.equal(get.headers['access-control-allow-origin'], A);
  assert.equal(get.headers['access-control-allow-credentials'], undefined);

  const post = await app.inject({
    method: 'POST',
    url: '/',
    headers: { origin: A, 'content-type': 'text/plain' },
    payload: 'x',
  });
  assert.equal(post.statusCode, 200);
  assert.equal(post.headers['access-control-allow-origin'], A);

  const pre = await app.inject({
    method: 'OPTIONS',
    url: '/',
    headers: { origin: A, 'access-control-request-method': 'POST' },
  });
  assert.equal(pre.statusCode, 204);
  assert.equal(pre.headers['access-control-allow-origin'], A);
  await app.close();
});

test('allow-list: unlisted origin gets no CORS headers, same status and body', async () => {
  const app = await mkApp([A]);
  const get = await app.inject({
    method: 'GET',
    url: '/',
    headers: { origin: B },
  });
  assert.equal(get.statusCode, 200);
  assert.equal(get.body, 'hello');
  assert.equal(get.headers['access-control-allow-origin'], undefined);
  assert.equal(get.headers['access-control-allow-credentials'], undefined);

  const post = await app.inject({
    method: 'POST',
    url: '/',
    headers: { origin: B, 'content-type': 'text/plain' },
    payload: 'x',
  });
  assert.equal(post.statusCode, 200);
  assert.equal(post.body, 'hello');
  assert.equal(post.headers['access-control-allow-origin'], undefined);

  const pre = await app.inject({
    method: 'OPTIONS',
    url: '/',
    headers: { origin: B, 'access-control-request-method': 'POST' },
  });
  assert.equal(pre.statusCode, 204);
  assert.equal(pre.headers['access-control-allow-origin'], undefined);
  await app.close();
});

test('parseAllowedOrigins: unset or blank keeps the default', () => {
  assert.equal(parseAllowedOrigins(undefined), undefined);
  assert.equal(parseAllowedOrigins(''), undefined);
  assert.equal(parseAllowedOrigins('   '), undefined);
});

test('parseAllowedOrigins: valid list is trimmed and returned', () => {
  assert.deepEqual(parseAllowedOrigins(`${A}, http://localhost:3000`), [
    A,
    'http://localhost:3000',
  ]);
});

test('parseAllowedOrigins: invalid values throw', () => {
  for (const bad of [
    '*',
    'example.com',
    `${A}/`,
    `${A}/path`,
    `${A},`,
    'ftp://x.example.com',
    'not a url',
  ]) {
    assert.throws(() => parseAllowedOrigins(bad), /CORS_ALLOWED_ORIGINS/, bad);
  }
});

test('server.js stops the start with a log line on an invalid CORS_ALLOWED_ORIGINS', () => {
  const server = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    'server.js',
  );
  const res = spawnSync(process.execPath, [server], {
    env: { ...process.env, CORS_ALLOWED_ORIGINS: 'bogus', PORT: '0' },
    encoding: 'utf8',
    timeout: 10000,
  });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Invalid CORS_ALLOWED_ORIGINS entry \\"bogus/);
});
