import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { classify, pickRuntime } from './runtime.js';
import { buildApp } from './app.js';

const CORE = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
const COMPONENT = [0x00, 0x61, 0x73, 0x6d, 0x0d, 0x00, 0x01, 0x00];
const FUTURE = [0x00, 0x61, 0x73, 0x6d, 0x0e, 0x00, 0x01, 0x00];

function tmp() {
  return mkdtempSync(path.join(tmpdir(), 'wasm-runner-test-'));
}

// A stub runtime: records argv (one per line) and stdin, then runs `body`.
function writeStub(binDir, name, body) {
  const file = path.join(binDir, name);
  writeFileSync(
    file,
    `#!/bin/sh\nprintf '%s\\n' "$@" > "${file}.argv"\n${body}\n`
  );
  chmodSync(file, 0o755);
  return file;
}

const ECHO = 'cat > "$0.stdin"\nprintf "out:"\ncat "$0.stdin"';

function setup(header = CORE) {
  const dir = tmp();
  const binDir = path.join(dir, 'bin');
  const wasmPath = path.join(dir, 'main.wasm');
  writeFileSync(wasmPath, Buffer.from(header));
  return { dir, binDir, wasmPath };
}

async function mkApp(env, logLines) {
  const stream = {
    write(line) {
      logLines.push(line);
    },
  };
  const app = buildApp({
    binDir: env.binDir,
    wasmPath: env.wasmPath,
    logger: { level: 'debug', stream },
  });
  await app.ready();
  return app;
}

function stubs(env, { edge = ECHO, time = ECHO } = {}) {
  mkdirSync(env.binDir, { recursive: true });
  writeStub(env.binDir, 'wasmedge', edge);
  writeStub(env.binDir, 'wasmtime', time);
}

test('classify header table', async () => {
  assert.equal(classify(Buffer.from(CORE)), 'core');
  assert.equal(classify(Buffer.from(COMPONENT)), 'component');
  assert.equal(classify(Buffer.from(FUTURE)), 'component');
  assert.equal(classify(Buffer.from(CORE.slice(0, 7))), 'core');
  assert.equal(classify(Buffer.alloc(0)), 'core');
  assert.equal(classify(Buffer.from('hello world')), 'core');
});

test('pickRuntime picks per file, missing file is wasmedge, no caching', async () => {
  const dir = tmp();
  const p = path.join(dir, 'm.wasm');
  const pick = async (bytes) => {
    if (bytes) writeFileSync(p, bytes);
    return (await pickRuntime(p, '/bin-dir')).name;
  };
  assert.equal(await pick(Buffer.from(CORE)), 'wasmedge');
  assert.equal(await pick(Buffer.from(COMPONENT)), 'wasmtime');
  assert.equal(await pick(Buffer.from(FUTURE)), 'wasmtime');
  assert.equal(await pick(Buffer.from(CORE.slice(0, 7))), 'wasmedge');
  assert.equal(await pick(Buffer.alloc(0)), 'wasmedge');
  assert.equal(await pick(Buffer.from('plain text file')), 'wasmedge');
  assert.equal(await pick(Buffer.from(COMPONENT)), 'wasmtime');
  assert.equal(await pickRuntime(path.join(dir, 'nope.wasm'), '/b').then((r) => r.name), 'wasmedge');
});

test('argv: wasmedge gets only wasmPath, wasmtime gets run wasmPath', async () => {
  for (const [header, name, expected] of [
    [CORE, 'wasmedge', (w) => [w]],
    [COMPONENT, 'wasmtime', (w) => ['run', w]],
  ]) {
    const env = setup(header);
    stubs(env);
    const logs = [];
    const app = await mkApp(env, logs);
    const res = await app.inject({ method: 'GET', url: '/' });
    assert.equal(res.statusCode, 200);
    const argv = readFileSync(path.join(env.binDir, `${name}.argv`), 'utf8')
      .split('\n')
      .slice(0, -1);
    assert.deepEqual(argv, expected(env.wasmPath));
    await app.close();
  }
});

test('passing path: both runtimes return 200 plus stdout, body reaches stdin', async () => {
  for (const [header, name] of [
    [CORE, 'wasmedge'],
    [COMPONENT, 'wasmtime'],
  ]) {
    const env = setup(header);
    stubs(env);
    const app = await mkApp(env, []);
    const get = await app.inject({ method: 'GET', url: '/' });
    assert.equal(get.statusCode, 200);
    assert.equal(get.body, 'out:');
    const post = await app.inject({
      method: 'POST',
      url: '/',
      headers: { 'content-type': 'text/plain' },
      body: 'hello there',
    });
    assert.equal(post.statusCode, 200);
    assert.equal(post.body, 'out:hello there');
    assert.equal(readFileSync(path.join(env.binDir, `${name}.stdin`), 'utf8'), 'hello there');
    const hex = await app.inject({
      method: 'POST',
      url: '/',
      headers: { 'content-type': 'text/plain' },
      body: '48656c6c6f',
    });
    assert.equal(hex.statusCode, 200);
    assert.equal(hex.body, 'out:Hello');
    await app.close();
  }
});

test('failure paths still answer 200 plus stdout', async () => {
  const env = setup(CORE);
  stubs(env, { edge: 'cat > /dev/null\nprintf "partial"\nexit 3' });
  const logs = [];
  let app = await mkApp(env, logs);
  let res = await app.inject({ method: 'GET', url: '/' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, 'partial');
  const line = logs.map((l) => JSON.parse(l)).find((l) => l.runtime === 'wasmedge');
  assert.equal(line.exitCode, 3);
  assert.equal(line.level, 40);
  await app.close();

  // signal
  stubs(env, { edge: 'printf "sig"\nkill -9 $$' });
  logs.length = 0;
  app = await mkApp(env, logs);
  res = await app.inject({ method: 'GET', url: '/' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, 'sig');
  const sigLine = logs.map((l) => JSON.parse(l)).find((l) => l.runtime === 'wasmedge');
  assert.equal(sigLine.signal, 'SIGKILL');
  await app.close();

  // spawn failure (ENOENT)
  const empty = setup(CORE);
  mkdirSync(empty.binDir, { recursive: true });
  app = await mkApp(empty, []);
  res = await app.inject({ method: 'GET', url: '/' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, '');
  await app.close();

  // EPIPE: guest exits without reading a 1 MiB body, app survives
  stubs(env, { edge: 'printf "early"' });
  app = await mkApp(env, []);
  const big = 'x'.repeat(1024 * 1024);
  for (let i = 0; i < 2; i++) {
    res = await app.inject({
      method: 'POST',
      url: '/',
      headers: { 'content-type': 'text/plain' },
      body: big,
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, 'early');
  }
  await app.close();
});

test('logs: one line per request, stderrTail capped, no body or stdout', async () => {
  const env = setup(COMPONENT);
  stubs(env, {
    time: 'cat > /dev/null\nhead -c 10240 /dev/zero | tr "\\0" "e" >&2\nprintf "STDOUTSECRET"',
  });
  const logs = [];
  const app = await mkApp(env, logs);
  const res = await app.inject({
    method: 'POST',
    url: '/',
    headers: { 'content-type': 'text/plain' },
    body: 'BODYMARKER',
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, 'STDOUTSECRET');
  const parsed = logs.map((l) => JSON.parse(l));
  const runs = parsed.filter((l) => l.runtime);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].runtime, 'wasmtime');
  assert.equal(runs[0].exitCode, 0);
  assert.equal(runs[0].signal, null);
  assert.equal(typeof runs[0].durationMs, 'number');
  assert.equal(Buffer.byteLength(runs[0].stderrTail), 4096);
  const all = logs.join('');
  assert.equal(all.includes('BODYMARKER'), false);
  assert.equal(all.includes('STDOUTSECRET'), false);
  await app.close();
});

test('app.js routes every output through sendOutput', async () => {
  const frame =
    "printf 'OSC-HTTP-Response: 1\\nContent-Type: application/x-test\\n\\n'\nprintf '\\377\\376\\000\\200'";
  const expected = Buffer.from([0xff, 0xfe, 0x00, 0x80]);
  for (const header of [CORE, COMPONENT]) {
    const env = setup(header);
    stubs(env, { edge: `cat > /dev/null\n${frame}`, time: `cat > /dev/null\n${frame}` });
    const app = await mkApp(env, []);
    const requests = [
      { method: 'GET', url: '/' },
      { method: 'POST', url: '/', headers: { 'content-type': 'text/plain' }, body: 'plain' },
      { method: 'POST', url: '/', headers: { 'content-type': 'text/plain' }, body: 'abcdef' },
    ];
    for (const r of requests) {
      const res = await app.inject(r);
      assert.equal(res.statusCode, 200);
      assert.match(res.headers['content-type'], /^application\/x-test/);
      assert.deepEqual(res.rawPayload, expected);
    }
    await app.close();
  }
});
