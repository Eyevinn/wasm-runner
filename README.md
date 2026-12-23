# wasm-runner

Docker container that downloads a WASM compiled file and running it on the [WasmEdge](https://github.com/WasmEdge/WasmEdge) runtime (core modules) or the [Wasmtime](https://github.com/bytecodealliance/wasmtime) runtime (components). Available as an open web service in [Eyevinn Open Source Cloud](https://docs.osaas.io/osaas.wiki/Service%3A-WASM-Runner.html).

[![Badge OSC](https://img.shields.io/badge/Evaluate-24243B?style=for-the-badge&logo=data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjQiIGhlaWdodD0iMjQiIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPGNpcmNsZSBjeD0iMTIiIGN5PSIxMiIgcj0iMTIiIGZpbGw9InVybCgjcGFpbnQwX2xpbmVhcl8yODIxXzMxNjcyKSIvPgo8Y2lyY2xlIGN4PSIxMiIgY3k9IjEyIiByPSI3IiBzdHJva2U9ImJsYWNrIiBzdHJva2Utd2lkdGg9IjIiLz4KPGRlZnM%2BCjxsaW5lYXJHcmFkaWVudCBpZD0icGFpbnQwX2xpbmVhcl8yODIxXzMxNjcyIiB4MT0iMTIiIHkxPSIwIiB4Mj0iMTIiIHkyPSIyNCIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPgo8c3RvcCBzdG9wLWNvbG9yPSIjQzE4M0ZGIi8%2BCjxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iIzREQzlGRiIvPgo8L2xpbmVhckdyYWRpZW50Pgo8L2RlZnM%2BCjwvc3ZnPgo%3D)](https://www.liivo.ai/service/eyevinn-wasm-runner.html?utm_source=github&utm_medium=readme&utm_campaign=wasm-runner)

## Supported WASM modules

The runner starts the module once per HTTP request and chooses the runtime from the module itself:

- A core WebAssembly module built for WASI preview 1 that exports `_start` runs on WasmEdge. Rust (`wasm32-wasip1`), TinyGo (`-target wasm32-wasip1`) and C/C++ with a WASI SDK all produce such a module.
- A WASI preview 2 command component (it exports `wasi:cli/run`, for example Rust built for `wasm32-wasip2`) runs on Wasmtime.

Spin (Fermyon) applications, components that export `wasi:http/incoming-handler`, and in-container build steps are not supported. Spin has a different entry point, so a Spin build does not run here.

The runner does not turn a failed start into an error status. It always answers 200 with whatever the module wrote to stdout.

For several HTTP routes, use a Node.js, Python or Go My App instead.

## Usage

Build container image:

```
% docker build -t wasm-runner:local .
```

Create a sample application (example in Rust)

```rust
fn main() {
  println!("Hello, world!");
}
```

Compile to wasm:

```
% rustup target add wasm32-wasip1
% rustc main.rs --target wasm32-wasip1
```

To build a WASI preview 2 command component instead:

```
% rustup target add wasm32-wasip2
% rustc main.rs --target wasm32-wasip2
```

Upload `main.wasm` to a bucket for download and then run the container providing the URL to the WASM file:

```
% docker run --rm \
  -p 8080:8080 \
  -e WASM_URL=https://eyevinnlab-birme.minio-minio.auto.prod.osaas.io/code/main.wasm \
  wasm-runner:local
```

Alternatively, provide a GitHub repository URL containing a `.wasm` file:

```
% docker run --rm \
  -p 8080:8080 \
  -e GITHUB_URL=https://github.com/<org>/<repo>/ \
  wasm-runner:local
```

For private repositories, provide a GitHub personal access token:

```
% docker run --rm \
  -p 8080:8080 \
  -e GITHUB_URL=https://github.com/<org>/<repo>/ \
  -e GITHUB_TOKEN=<token> \
  wasm-runner:local
```

You can specify a branch or tag using a URL fragment on `GIT_URL` or `GITHUB_URL`. If it cannot be checked out, the runner still starts from the default branch head and logs an `ERROR` line naming the requested ref and the commit that runs instead.

```
% docker run --rm \
  -p 8080:8080 \
  -e GITHUB_URL=https://github.com/<org>/<repo>#<branch-or-tag> \
  wasm-runner:local
```

The entrypoint will clone the repository, find the first `.wasm` file, and run it. The WASM module is expected to follow the [WASI](https://wasi.dev/) convention and export a `_start` entry point (core modules, run by `wasmedge`) or be a WASI preview 2 command component (run by `wasmtime`).

The WASM application `main.wasm` can now be invoked through the HTTP server on port 8080. Provides these endpoints:

| Method | Path | Description |
| ------ | ---- | ----------- |
| GET    | /    | Invoke the application and return what the application writes to STDOUT |
| POST   | /    | Invoke the application and the request body is provided to the application on STDIN. Return STDOUT output |

```
% curl http://localhost:8080/
Hello, world!
```

### Sending a request body

A POST body reaches the application on STDIN as sent, with these rules:

- `Content-Type: application/octet-stream` delivers the body byte for byte. This is the explicit way to send binary input, and also the way to send text that happens to look like hex.
- Any other content type (for example `text/plain`) delivers the body as sent, except for the legacy rule below.
- A POST with no body and no `Content-Type` gives the application an empty STDIN, like a GET.

```
% curl -X POST -H 'Content-Type: application/octet-stream' --data-binary @input.bin http://localhost:8080/
```

Legacy hex rule: a `text/plain` body that consists only of hex digits (`0-9`, `a-f`, `A-F`) and has an even number of them is decoded to bytes before it reaches STDIN, so `48656c6c6f` arrives as `Hello`. This stays for existing callers. A body with an odd number of hex digits, or with any other character, is delivered unchanged. New callers should use `application/octet-stream` instead of relying on this rule.

### Binary and non-text responses

By default the runner returns STDOUT as text with `Content-Type: text/plain; charset=utf-8`. A module that needs to return raw bytes with its own content type (for example an image) can opt in by starting STDOUT with a header block:

```
OSC-HTTP-Response: 1
Content-Type: image/png

<raw bytes>
```

- The first line must be exactly `OSC-HTTP-Response: 1`, followed by a newline (`\n` or `\r\n`). Output that does not start with it is returned as before.
- `Content-Type` is required and may appear once. No other header is supported.
- An empty line ends the header block. Everything after it is sent unmodified as the response body, with status 200.
- If the block is malformed, the runner answers 500 with a `text/plain` message starting `Invalid OSC-HTTP-Response header block:` and the reason. The header block must end within the first 8192 bytes.

Example in Rust, using only the standard library:

```rust
use std::io::Write;
fn main() {
    let png: &[u8] = include_bytes!("logo.png");
    let mut out = std::io::stdout().lock();
    out.write_all(b"OSC-HTTP-Response: 1\nContent-Type: image/png\n\n").unwrap();
    out.write_all(png).unwrap();
    out.flush().unwrap();
}
```

```
% curl -s http://localhost:8080/ -o out.png
```

## Environment Variables

| Variable | Required | Description |
| -------- | -------- | ----------- |
| `WASM_URL` | Yes* | URL to a `.wasm` file to download and run. Mutually exclusive with `GITHUB_URL` / `GIT_URL`. |
| `GITHUB_URL` | Yes* | URL to a GitHub repository containing a `.wasm` file. Mutually exclusive with `WASM_URL`. Alias for `GIT_URL`. |
| `GIT_URL` | Yes* | URL to a Git repository containing a `.wasm` file. Supports a branch or tag suffix (`#<branch-or-tag>`). Mutually exclusive with `WASM_URL`. |
| `GITHUB_TOKEN` | No | Personal access token for cloning private GitHub repositories. Alias for `GIT_TOKEN`. |
| `GIT_TOKEN` | No | Personal access token for cloning private Git repositories. |
| `CONFIG_SVC` | No | Hostname of the OSC parameter store service. When set alongside `OSC_ACCESS_TOKEN`, environment variables are loaded from the config service before the WASM module starts. |
| `OSC_ACCESS_TOKEN` | No | OSC service access token. Required for config service integration (`CONFIG_SVC`). |
| `OSC_REFRESH_TOKEN` | No | Set by the runner from the original `OSC_ACCESS_TOKEN` before the token exchange. |
| `CONFIG_API_KEY` | No | API key for encrypted parameter store. When set alongside `OSC_ACCESS_TOKEN` and `CONFIG_SVC`, secret parameters are decrypted before being injected as environment variables. |
| `CORS_ALLOWED_ORIGINS` | No | Comma-separated list of origins (for example `https://app.example.com`) that may read responses from a browser. |

\* Exactly one of `WASM_URL`, `GITHUB_URL`, or `GIT_URL` must be provided.

CORS policy: the runner answers any origin with `Access-Control-Allow-Origin: *` and never sends `Access-Control-Allow-Credentials`, unless `CORS_ALLOWED_ORIGINS` lists origins, in which case only those get CORS headers (an invalid value stops the start).

## Updating the runtimes

The image installs two runtimes. Both versions are pinned in the `Dockerfile`
(`WASMTIME_VERSION`, `WASMEDGE_VERSION`) and a build fails when a check does
not hold.

**Wasmtime.** Stay on a long-term support (LTS) line (36 and 48 at the time of
writing, see https://docs.wasmtime.dev/stability-release.html). To bump:

1. Pick the newest patch release of the LTS line and read the advisories at
   https://github.com/bytecodealliance/wasmtime/security/advisories.
2. Read the digests of the two Linux archives:
   `gh api repos/bytecodealliance/wasmtime/releases/tags/v<V> --jq '.assets[]|{name,digest}'`
   (the release publishes no `SHA256SUMS`). Use `wasmtime-v<V>-x86_64-linux.tar.xz`
   and `wasmtime-v<V>-aarch64-linux.tar.xz`.
3. Update `PINNED_VERSION`, `SHA256_X86_64` and `SHA256_AARCH64` in
   `scripts/install-wasmtime.sh` and `WASMTIME_VERSION` in the `Dockerfile`.
4. Run `tests/test-runtimes-real.sh` and `tests/test-image.sh`.

**WasmEdge.** To bump, set `WASMEDGE_VERSION` in the `Dockerfile` to the new
release tag. The install script at a tag fetches `install.py` from `master`
unless `INSTALL_PY_URL` is set, so the `Dockerfile` sets it to the same tag. The
build step fails unless `/runner/bin/wasmedge --version` contains the pinned
version. Check that `-v <tag>` is still accepted by `utils/install.sh` at the
new tag, then run the two test scripts above.

## Contributing

See [CONTRIBUTING](CONTRIBUTING.md)

## License

This project is licensed under the MIT License, see [LICENSE](LICENSE).

# Support

Join our [community on Slack](http://slack.streamingtech.se) where you can post any questions regarding any of our open source projects. Eyevinn's consulting business can also offer you:

- Further development of this component
- Customization and integration of this component into your platform
- Support and maintenance agreement

Contact [sales@eyevinn.se](mailto:sales@eyevinn.se) if you are interested.

# About Eyevinn Technology

[Eyevinn Technology](https://www.eyevinntechnology.se) is an independent consultant firm specialized in video and streaming. Independent in a way that we are not commercially tied to any platform or technology vendor. As our way to innovate and push the industry forward we develop proof-of-concepts and tools. The things we learn and the code we write we share with the industry in [blogs](https://dev.to/video) and by open sourcing the code we have written.

Want to know more about Eyevinn and how it is to work here. Contact us at work@eyevinn.se!
