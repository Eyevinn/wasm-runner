import Fastify from 'fastify';
import cors from '@fastify/cors';
import { spawn } from 'node:child_process';
import { sendOutput } from './response.js';
import { pickRuntime } from './runtime.js';

const STDERR_TAIL_BYTES = 4096;

export function buildApp({
  binDir = '/runner/bin',
  wasmPath = '/usercontent/main.wasm',
  logger = true,
  // Array of allowed origins; undefined keeps the default of any origin.
  corsAllowedOrigins = undefined,
} = {}) {
  const fastify = Fastify({ logger });
  fastify.register(cors, {
    origin: corsAllowedOrigins && corsAllowedOrigins.length > 0 ? corsAllowedOrigins : '*',
  });

  async function _runWasm(reqBody) {
    const runtime = await pickRuntime(wasmPath, binDir);
    return new Promise((resolve) => {
      const started = Date.now();
      const d = [];
      let tail = Buffer.alloc(0);
      let done = false;
      const child = spawn(runtime.bin, runtime.args);
      child.stdout.on('data', (data) => {
        d.push(data);
      });
      // Drain stderr so a chatty guest never blocks on a full pipe.
      child.stderr.on('data', (data) => {
        tail = Buffer.concat([tail, data]);
        if (tail.length > STDERR_TAIL_BYTES) {
          tail = tail.subarray(tail.length - STDERR_TAIL_BYTES);
        }
      });
      child.stderr.on('error', () => {});
      child.stdout.on('error', () => {});
      child.stdin.on('error', (err) => {
        fastify.log.debug(
          { runtime: runtime.name, err: err.code || err.message },
          'stdin write failed'
        );
      });
      child.on('error', (err) => {
        fastify.log.warn(
          { runtime: runtime.name, err: err.code || err.message },
          'failed to run wasm runtime'
        );
        if (!done) {
          done = true;
          resolve(Buffer.concat(d));
        }
      });
      child.on('close', (code, signal) => {
        if (done) return;
        done = true;
        const entry = {
          runtime: runtime.name,
          exitCode: code,
          signal,
          durationMs: Date.now() - started,
        };
        if (tail.length > 0) entry.stderrTail = tail.toString('utf8');
        if ((code !== null && code !== 0) || signal) {
          fastify.log.warn(entry, 'wasm run finished');
        } else {
          fastify.log.info(entry, 'wasm run finished');
        }
        resolve(Buffer.concat(d));
      });
      child.stdin.write(reqBody || Buffer.from([]));
      child.stdin.end('');
    });
  }

  fastify.get('/', async (request, reply) => {
    let buf = await _runWasm();
    sendOutput(reply, buf);
  });

  fastify.post('/', async (request, reply) => {
    if (request.body.match(/^[\da-f]+$/i)) {
      const typedArray = new Uint8Array(
        request.body.match(/[\da-f]{2}/gi).map(function (h) {
          return parseInt(h, 16);
        })
      );
      let buf = await _runWasm(typedArray);
      sendOutput(reply, buf);
    } else {
      let buf = await _runWasm(request.body);
      sendOutput(reply, buf);
    }
  });

  return fastify;
}
