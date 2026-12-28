//! Build script for `rhizome-render`.
//!
//! Turns the colours and icons in `assets/` into Rust, for `src/theme.rs` and
//! `src/icons.rs`. `just assets` writes those tables from the design tokens and
//! the web app's icons, so a build needs neither Node nor the web app.

#[path = "build/tables.rs"]
mod tables;

use std::error::Error;
use std::path::Path;
use std::{env, fs};

fn main() -> Result<(), Box<dyn Error>> {
    println!("cargo::rerun-if-changed=build.rs");
    if env::var_os("CARGO_FEATURE_PICTURES").is_some() {
        generate("assets/colors.txt", tables::palettes, "palettes.rs")?;
        generate("assets/icons.txt", tables::icons, "icons.rs")?;
    }
    Ok(())
}

/// Writes what `convert` makes of the file `table` to `code` in `OUT_DIR`.
fn generate(
    table: &str,
    convert: fn(&str) -> Result<String, String>,
    code: &str,
) -> Result<(), Box<dyn Error>> {
    println!("cargo::rerun-if-changed={table}");
    let rust = fs::read_to_string(table)
        .map_err(|error| error.to_string())
        .and_then(|text| convert(&text))
        .map_err(|problem| format!("{table}, which `just assets` writes: {problem}"))?;
    fs::write(Path::new(&env::var("OUT_DIR")?).join(code), rust)?;
    Ok(())
}
