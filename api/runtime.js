import { open } from 'node:fs/promises';
import path from 'node:path';

// Component Model preamble is `magic version layer`: 00 61 73 6d, then two
// bytes of version, then layer 01 00. Core modules carry 01 00 00 00 in bytes
// 4-7. Key on the layer (bytes 6-7), never on the version bytes (4-5).
export function classify(header) {
  if (
    header.length >= 8 &&
    header[0] === 0x00 &&
    header[1] === 0x61 &&
    header[2] === 0x73 &&
    header[3] === 0x6d &&
    header[6] === 0x01 &&
    header[7] === 0x00
  ) {
    return 'component';
  }
  return 'core';
}

// Reads the module header on every request (no cache). Any read error falls
// back to WasmEdge, which is what a missing file does today.
export async function pickRuntime(wasmPath, binDir) {
  let kind = 'core';
  let handle;
  try {
    handle = await open(wasmPath, 'r');
    const buf = Buffer.alloc(8);
    const { bytesRead } = await handle.read(buf, 0, 8, 0);
    kind = classify(buf.subarray(0, bytesRead));
  } catch {
    kind = 'core';
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
  if (kind === 'component') {
    return {
      name: 'wasmtime',
      bin: path.join(binDir, 'wasmtime'),
      args: ['run', wasmPath],
    };
  }
  return { name: 'wasmedge', bin: path.join(binDir, 'wasmedge'), args: [wasmPath] };
}
