//! Draws a view of a Rhizome model without a browser.
//!
//! A [`Scene`] is what the view shows, and a [`Drawing`] is where all of it
//! goes. A [`NoteDrawing`] is the same for the Markdown of a note. The web app
//! paints them on its canvas. With the feature `pictures`, the crate also
//! writes them as an SVG or PNG file.

pub mod breakdown;
pub mod diagram;
pub mod drawing;
pub mod geometry;
mod markdown;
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
#[path = "../build/fonts.rs"]
mod fonts;
#[cfg(all(test, feature = "pictures"))]
#[path = "../build/tables.rs"]
mod tables;
pub mod text;
#[cfg(feature = "pictures")]
mod theme;

pub use breakdown::Breakdown;
pub use diagram::{Diagram, DiagramError};
pub use drawing::Drawing;
pub use notes::NoteDrawing;
pub use scene::Scene;
#[cfg(feature = "pictures")]
pub use svg::{Look, Picture};
#[cfg(feature = "pictures")]
pub use theme::Theme;

/// The built-in fonts are damaged.
#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
#[error("cannot read the built-in fonts")]
pub struct FontError;

/// Why a picture could not be made.
#[cfg(feature = "pictures")]
#[derive(Debug, thiserror::Error)]
pub enum PictureError {
    /// The built-in fonts are damaged.
    #[error(transparent)]
    Font(#[from] FontError),
    /// The picture is too large to draw.
    #[error("the picture is too large")]
    Size,
    /// The picture could not be turned into a PNG file.
    #[error("cannot make a PNG file: {0}")]
    Png(String),
}
