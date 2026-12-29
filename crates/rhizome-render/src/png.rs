//! A picture as a PNG file.

use crate::{Picture, PictureError};
use resvg::tiny_skia::{Pixmap, Transform};
use resvg::usvg::{Options, Resolvers, Tree};

/// The largest picture that is drawn, in pixels. It takes 400 MB of memory.
const MAX_PIXELS: u64 = 100_000_000;

impl Picture {
    /// The picture as a PNG file, with `scale` pixels for each unit of the
    /// canvas.
    ///
    /// # Errors
    /// Fails if the picture is too large at this scale, or can't be drawn.
    pub fn png(&self, scale: u8) -> Result<Vec<u8>, PictureError> {
        rasterize(&self.tree()?, f32::from(scale))
    }

    /// The picture as a PNG file, with one pixel for each unit of the canvas,
    /// or fewer to keep both sides within `max_side` pixels.
    ///
    /// # Errors
    /// Fails if the picture can't be drawn.
    pub fn png_within(&self, max_side: u16) -> Result<Vec<u8>, PictureError> {
        let tree = self.tree()?;
        let longest = tree.size().width().max(tree.size().height());
        rasterize(&tree, (f32::from(max_side) / longest).min(1.0))
    }

    fn tree(&self) -> Result<Tree, PictureError> {
        Tree::from_str(&self.svg, &Options::default(), &Resolvers::default())
            .map_err(|error| PictureError::Png(error.to_string()))
    }
}

fn rasterize(tree: &Tree, scale: f32) -> Result<Vec<u8>, PictureError> {
    let size = tree
        .size()
        .to_int_size()
        .scale_by(scale)
        .filter(|size| {
            let pixels = u64::from(size.width()).saturating_mul(u64::from(size.height()));
            pixels <= MAX_PIXELS
        })
        .ok_or(PictureError::Size)?;
    let mut pixels = Pixmap::new(size.width(), size.height()).ok_or(PictureError::Size)?;
    let transform = Transform::from_scale(scale, scale);
    resvg::render(tree, transform, &mut pixels.as_mut());
    pixels
        .encode_png()
        .map_err(|error| PictureError::Png(error.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Drawing, Look, Scene, Theme};

    fn picture(theme: Theme, grid: bool) -> Picture {
        let scene = Scene::default();
        Picture::new("", &Drawing::of(&scene).unwrap(), Look { theme, grid }).unwrap()
    }

    /// The colour of a pixel, such as `#0a0a0a`.
    fn color(pixels: &Pixmap, x: u32, y: u32) -> String {
        let color = pixels.pixel(x, y).unwrap().demultiply();
        assert_eq!(color.alpha(), 255);
        format!(
            "#{:02x}{:02x}{:02x}",
            color.red(),
            color.green(),
            color.blue()
        )
    }

    #[test]
    fn a_png_has_the_size_and_the_colours_of_the_picture() {
        for scale in [1, 3] {
            let png = picture(Theme::Dark, true).png(scale).unwrap();
            let pixels = Pixmap::decode_png(&png).unwrap();
            // The picture reaches from -45 to 145.
            let size = 190 * u32::from(scale);
            assert_eq!((pixels.width(), pixels.height()), (size, size));
            assert_eq!(color(&pixels, 0, 0), "#0a0a0a");
        }
    }

    #[test]
    fn a_png_within_a_size_is_made_smaller_but_never_larger() {
        // 190 by 190 units.
        for (max_side, side) in [(1000, 190), (95, 95)] {
            let png = picture(Theme::Light, false).png_within(max_side).unwrap();
            let pixels = Pixmap::decode_png(&png).unwrap();
            assert_eq!((pixels.width(), pixels.height()), (side, side));
        }
    }

    #[test]
    fn a_damaged_picture_is_not_called_too_large() {
        let picture = Picture {
            svg: "<svg".to_owned(),
        };
        assert!(matches!(picture.png(1), Err(PictureError::Png(_))));
    }

    #[test]
    fn a_picture_with_too_many_pixels_is_refused() {
        // 11,400 by 11,400.
        let result = picture(Theme::Light, false).png(60);
        assert!(matches!(result, Err(PictureError::Size)));
    }
}
