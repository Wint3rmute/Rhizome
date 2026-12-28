//! Build script for `rhizome-render`.
//!
//! Turns the colours and icons in `assets/` into Rust, for `src/theme.rs` and
//! `src/icons.rs`. `just assets` writes those tables from the design tokens and
//! the web app's icons, so a build needs neither Node nor the web app.
//!
//! Without the feature `pictures`, `src/text.rs` only lays text out. For that it
//! gets the fonts without the shapes of their letters, which are most of them.

#[path = "build/fonts.rs"]
mod fonts;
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
    } else {
        for font in ["Inter.ttf", "JetBrainsMono.ttf"] {
            let path = format!("assets/{font}");
            println!("cargo::rerun-if-changed={path}");
            let layout = fonts::without_shapes(&fs::read(&path)?)
                .ok_or_else(|| format!("{path} is not a TrueType font"))?;
            fs::write(Path::new(&env::var("OUT_DIR")?).join(font), layout)?;
        }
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
