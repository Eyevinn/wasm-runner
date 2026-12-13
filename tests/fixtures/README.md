# Test fixtures

Every `.wasm` here is committed next to its source. They are inputs for
`tests/test-runtimes-real.sh`, which runs the HTTP app against the real
Wasmtime and WasmEdge binaries. None of the tooling below is part of the
image or of CI.

## Core WASI preview 1 modules (WAT)

`p1-echo`, `p1-exit3`, `p1-trap`, `p1-unknown-import`. Assembled with
`wasm-tools` v1.263.0 (`wasm-tools-1.263.0-x86_64-linux.tar.gz`, sha256
`21c036c1740a0552124c79c6e2170cb61c5b016005671a6d5bc06cf642165431`):

    wasm-tools parse <name>.wat -o <name>.wasm

## WASI preview 2 command components (Rust)

`p2-echo`, `p2-trap`, `p2-http-response`. Built with Rust 1.99.1 for
`wasm32-wasip2` (no adapter). Channel manifest
`https://static.rust-lang.org/dist/channel-rust-1.99.1.toml`, sha256
`fb152be80975c194aa5fc684b2aec3a6e14e2b855efe2faa4e5f8ae6e590f463`. Components,
base `https://static.rust-lang.org/dist/2026-10-15/`, the `.tar.gz` variants
(a runner without `xz` can unpack them):

| File | sha256 |
| --- | --- |
| `rustc-1.99.1-x86_64-unknown-linux-gnu.tar.gz` | `85e7c0e6f21636f714e2a42966011364a6cc56b6548126d32144d6ba90904966` |
| `rust-std-1.99.1-x86_64-unknown-linux-gnu.tar.gz` | `d1290c05994a59c029e562cb75be1bddc6fb11a4c501e1b7b0f61d119c6cbb12` |
| `rust-std-1.99.1-wasm32-wasip2.tar.gz` | `689ddbe90e28ac0adbb3139954ca3dfb438d1933107c95c6b61fdc1d2a455a41` |

Check each with `sha256sum -c`, unpack, run `./install.sh --prefix=<scratch>/rust
--disable-ldconfig` in each directory, then:

    HOME=/nonexistent PATH=<scratch>/rust/bin:$PATH \
      rustc <name>.rs --target wasm32-wasip2 -C opt-level=s -C strip=symbols -o <name>.wasm

## Checksums of the committed binaries

    7a57a76dd2111a1cb43a3867eb027ce1abad9ae3981d431b6ae13d090e8a38c6  p1-echo.wasm
    f1279d84768d0078830a51fd6de5319e78713d7f2b4938bfc15c0daad90feea9  p1-exit3.wasm
    5962939bd660ef265eee9d0fce6db7575c93a0988ecfda7b26c8136af57d231b  p1-trap.wasm
    d2dd9a47059660af38731bb2de949b0cbcc23d41e82ac3f829aacb43bc25816f  p1-unknown-import.wasm
    6e42934cd767678380fb93f03e8abc386c4963ba5ef2ecf13203dbb06478cd16  p2-echo.wasm
    d700b948716af8f5a377c87c083180728fc68416a9f55bf67a50cd9f060d78e7  p2-http-response.wasm
    319fa779c379b588b76459ecbfc261cb2334bb2cdee81c1b55c9d199d6de7c44  p2-trap.wasm

## Headers

`od -A x -t x1z -N 16 p2-echo.wasm` (version `0d 00`, layer `01 00`):

    000000 00 61 73 6d 0d 00 01 00 07 51 01 42 08 04 00 08  >.asm.....Q.B....<

`od -A x -t x1z -N 16 p1-echo.wasm` (version `01 00 00 00`, layer `00 00`):

    000000 00 61 73 6d 01 00 00 00 01 0c 02 60 04 7f 7f 7f  >.asm.......`....<
