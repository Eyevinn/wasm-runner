// Runs the HTTP app (api/app.js) against the REAL Wasmtime and WasmEdge
// binaries and the committed fixtures in tests/fixtures/. Started by
// tests/test-runtimes-real.sh, which provides WASMTIME_BIN and WASMEDGE_BIN.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  symlinkSync,
  copyFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../api/app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, 'fixtures');
const { WASMTIME_BIN, WASMEDGE_BIN } = process.env;
if (!WASMTIME_BIN || !WASMEDGE_BIN) {
  throw new Error('WASMTIME_BIN and WASMEDGE_BIN must be set');
}

// The image runs the app as the `runner` user. Wasmtime creates a cache
// directory at startup and exits 1 when it cannot, so the Dockerfile sets
// XDG_CACHE_HOME to a directory that user owns. Mirror that here, and keep
// HOME unwritable so the test fails if the Dockerfile setting is ever dropped.
process.env.HOME = '/nonexistent';
process.env.XDG_CACHE_HOME = mkdtempSync(path.join(tmpdir(), 'real-cache-'));

// A bin dir with the two real binaries under the names the app looks for.
const binDir = path.join(mkdtempSync(path.join(tmpdir(), 'real-bin-')), 'bin');
mkdirSync(binDir);
symlinkSync(path.resolve(WASMTIME_BIN), path.join(binDir, 'wasmtime'));
symlinkSync(path.resolve(WASMEDGE_BIN), path.join(binDir, 'wasmedge'));

async function appFor(fixtureName) {
  const dir = mkdtempSync(path.join(tmpdir(), 'real-run-'));
  const wasmPath = path.join(dir, 'main.wasm');
  if (fixtureName) copyFileSync(path.join(fixtures, fixtureName), wasmPath);
  return makeApp(wasmPath);
}

async function makeApp(wasmPath) {
  const logs = [];
  const app = buildApp({
    binDir,
    wasmPath,
    logger: {
      level: 'debug',
      stream: { write: (line) => logs.push(JSON.parse(line)) },
    },
  });
  await app.ready();
  const finished = () => logs.filter((l) => l.msg === 'wasm run finished');
  return { app, logs, finished };
}

function post(app, payload) {
  return app.inject({
    method: 'POST',
    url: '/',
    headers: { 'content-type': 'text/plain' },
    payload,
  });
}

test('AC3: p1-echo through real WasmEdge', async () => {
  const { app, finished } = await appFor('p1-echo.wasm');
  const res = await post(app, 'hello');
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, 'hello');
  assert.equal(finished()[0].runtime, 'wasmedge');
  assert.equal(finished()[0].exitCode, 0);
  await app.close();
});

test('AC3: p1-exit3 answers 200 plus partial, logs exitCode 3 at warn', async () => {
  const { app, finished } = await appFor('p1-exit3.wasm');
  const res = await post(app, 'x');
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, 'partial');
  const entry = finished()[0];
  assert.equal(entry.runtime, 'wasmedge');
  assert.equal(entry.exitCode, 3);
  assert.equal(entry.level, 40);
  await app.close();
});

test('AC4: p2-echo is a component and runs through real Wasmtime', async () => {
  const { classify } = await import('../api/runtime.js');
  const { readFileSync } = await import('node:fs');
  const header = readFileSync(path.join(fixtures, 'p2-echo.wasm')).subarray(
    0,
    16,
  );
  assert.deepEqual(
    [...header.subarray(0, 8)],
    [0, 0x61, 0x73, 0x6d, 0x0d, 0, 1, 0],
  );
  assert.equal(classify(header), 'component');
  const core = readFileSync(path.join(fixtures, 'p1-echo.wasm')).subarray(0, 8);
  assert.deepEqual([...core], [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
  assert.equal(classify(core), 'core');

  const { app, finished } = await appFor('p2-echo.wasm');
  const res = await post(app, 'hello');
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, 'hello');
  assert.equal(finished()[0].runtime, 'wasmtime');
  await app.close();
});

test('AC5: GET and POST on core (WasmEdge) and component (Wasmtime)', async () => {
  for (const [fixture, runtime] of [
    ['p1-echo.wasm', 'wasmedge'],
    ['p2-echo.wasm', 'wasmtime'],
  ]) {
    const { app, finished } = await appFor(fixture);
    const posted = await post(app, 'hello');
    assert.equal(posted.statusCode, 200, fixture);
    assert.equal(posted.body, 'hello', fixture);
    const got = await app.inject({ method: 'GET', url: '/' });
    assert.equal(got.statusCode, 200, fixture);
    assert.equal(got.body, '', fixture);
    const entries = finished();
    assert.equal(entries.length, 2, fixture);
    for (const e of entries) {
      assert.equal(e.runtime, runtime, fixture);
      assert.equal(e.exitCode, 0, fixture);
    }
    await app.close();
  }
});

test('AC5: p2-http-response delivers the raw bytes and content type', async () => {
  const { app } = await appFor('p2-http-response.wasm');
  const res = await app.inject({ method: 'GET', url: '/' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'application/octet-stream');
  assert.deepEqual([...res.rawPayload], [0x00, 0xff, 0x80, 0x0a, 0x0d, 0x7f]);
  await app.close();
});

test('AC6: p1-trap on WasmEdge answers 200 plus partial, non-zero exit at warn', async () => {
  const { app, finished } = await appFor('p1-trap.wasm');
  const res = await post(app, 'x');
  assert.equal(res.statusCode, 200);
  // WasmEdge prints its own error report on stdout, after the guest output.
  assert.ok(res.body.startsWith('partial'));
  assert.match(res.body, /unreachable/);
  const entry = finished()[0];
  assert.equal(entry.runtime, 'wasmedge');
  assert.notEqual(entry.exitCode, 0);
  assert.equal(entry.level, 40);
  await app.close();
});

test('AC6: p1-unknown-import on WasmEdge answers 200 with the WasmEdge report as the body', async () => {
  const { app, finished } = await appFor('p1-unknown-import.wasm');
  const res = await post(app, 'x');
  assert.equal(res.statusCode, 200);
  // WasmEdge reports the instantiation failure on stdout, not stderr.
  assert.match(res.body, /instantiation failed: unknown import/);
  const entry = finished()[0];
  assert.equal(entry.runtime, 'wasmedge');
  assert.notEqual(entry.exitCode, 0);
  assert.equal(entry.level, 40);
  await app.close();
});

test('AC6: p2-trap on Wasmtime answers 200 plus partial, non-zero exit at warn', async () => {
  const { app, finished } = await appFor('p2-trap.wasm');
  const res = await post(app, 'x');
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, 'partial');
  const entry = finished()[0];
  assert.equal(entry.runtime, 'wasmtime');
  assert.notEqual(entry.exitCode, 0);
  assert.equal(entry.level, 40);
  await app.close();
});

test('AC7: wall time of 20 sequential POST / on p2-echo (information only)', async () => {
  const { app } = await appFor('p2-echo.wasm');
  const times = [];
  for (let i = 0; i < 20; i++) {
    const t = process.hrtime.bigint();
    const res = await post(app, 'hello');
    times.push(Number(process.hrtime.bigint() - t) / 1e6);
    assert.equal(res.body, 'hello');
  }
  times.sort((a, b) => a - b);
  console.log(
    `# p2-echo 20x POST /: p50 ${times[9].toFixed(1)} ms, max ${times[19].toFixed(1)} ms`,
  );
  await app.close();
});

test('AC8: missing and 7-byte main.wasm answer 200 with the WasmEdge report, WasmEdge only', async () => {
  const missing = await appFor(null);
  const res1 = await post(missing.app, 'x');
  assert.equal(res1.statusCode, 200);
  assert.match(res1.body, /loading failed/);
  assert.ok(missing.finished().every((e) => e.runtime === 'wasmedge'));
  await missing.app.close();

  const dir = mkdtempSync(path.join(tmpdir(), 'real-short-'));
  const wasmPath = path.join(dir, 'main.wasm');
  writeFileSync(
    wasmPath,
    Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x0d, 0x00, 0x01]),
  );
  const short = await makeApp(wasmPath);
  const res2 = await post(short.app, 'x');
  assert.equal(res2.statusCode, 200);
  assert.match(res2.body, /loading failed/);
  assert.ok(short.logs.every((l) => l.runtime !== 'wasmtime'));
  assert.ok(short.finished().every((e) => e.runtime === 'wasmedge'));
  await short.app.close();
});
