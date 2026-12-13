use std::io::Write;

// Frame format of api/response.js: a header block, then the body bytes.
fn main() {
    let mut out = std::io::stdout();
    out.write_all(b"OSC-HTTP-Response: 1\nContent-Type: application/octet-stream\n\n")
        .unwrap();
    out.write_all(&[0x00, 0xff, 0x80, 0x0a, 0x0d, 0x7f]).unwrap();
    out.flush().unwrap();
}
