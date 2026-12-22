use std::path::Path;

fn main() {
    // `generate_context!` embeds ../dist; a placeholder lets Rust build before the UI.
    let index = Path::new("../dist/index.html");
    if !index.exists() {
        std::fs::create_dir_all("../dist").expect("create ../dist");
        std::fs::write(
            index,
            "<!doctype html><meta charset=\"utf-8\"><title>Litcius Data Analysis</title><p>Run <code>npm run build:analysis</code>.</p>",
        )
        .expect("write placeholder");
    }
    tauri_build::build();
}
