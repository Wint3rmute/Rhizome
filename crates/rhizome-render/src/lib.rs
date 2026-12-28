//! Draws a view of a Rhizome model without a browser.
//!
//! A [`Scene`] is what the view shows, and a [`Drawing`] is where all of it
//! goes. The web app paints a drawing on its canvas. With the feature
//! `pictures`, the crate also writes one as an SVG or PNG file.

pub mod breakdown;
pub mod drawing;
pub mod geometry;
pub mod notes;
pub mod scene;
mod tag;

#[cfg(feature = "pictures")]
mod icons;
#[cfg(feature = "pictures")]
mod png;
#[cfg(feature = "pictures")]
mod svg;
// From the build script, to test it.
#[cfg(all(test, feature = "pictures"))]
#[path = "../build/tables.rs"]
mod tables;
#[cfg(feature = "pictures")]
mod text;
#[cfg(feature = "pictures")]
mod theme;

pub use breakdown::Breakdown;
pub use drawing::Drawing;
pub use scene::Scene;
#[cfg(feature = "pictures")]
pub use svg::{Look, Picture};
#[cfg(feature = "pictures")]
pub use theme::Theme;

/// Why a picture could not be made.
#[cfg(feature = "pictures")]
#[derive(Debug, thiserror::Error)]
pub enum PictureError {
    /// The built-in fonts are damaged.
    #[error("cannot read the built-in fonts")]
    Font,
    /// The picture is too large to draw.
    #[error("the picture is too large")]
    Size,
}
