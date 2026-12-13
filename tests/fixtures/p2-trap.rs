use std::io::Write;

fn main() {
    let mut out = std::io::stdout();
    out.write_all(b"partial").unwrap();
    out.flush().unwrap();
    panic!("trap");
}
