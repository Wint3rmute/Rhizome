//! `rhizome render`: the views of a project as SVG or PNG files.

use std::fs;
use std::path::PathBuf;

use anyhow::Context as _;
use clap::{Args, ValueEnum};
use rhizome_core::{
    Diagnostic, DiagnosticCode, Model, Source, ViewDefinition, is_view_source, parse_views,
};
use rhizome_render::{Drawing, Look, Picture, Scene, Theme};

use crate::cli::{Checked, Cli, Results, check, report};

/// What `rhizome render` draws, and how.
#[derive(Args, Debug, Clone, PartialEq, Eq)]
pub struct RenderArgs {
    /// Path to the project directory (must contain main.hcl).
    #[arg(default_value = ".")]
    pub path: PathBuf,
    /// Draw only the view with this label. Can be given several times.
    #[arg(long = "view", value_name = "LABEL")]
    pub views: Vec<String>,
    /// Directory for the files. Created when it does not exist yet.
    #[arg(long, value_name = "DIR", default_value = ".")]
    pub out: PathBuf,
    /// File format.
    #[arg(long, value_enum, default_value_t)]
    pub format: Format,
    /// Colours of the pictures.
    #[arg(long, value_enum, default_value_t)]
    pub theme: ThemeName,
    /// Pixels of a PNG for each unit of the canvas.
    #[arg(long, value_name = "N", default_value_t = 2, value_parser = clap::value_parser!(u8).range(1..))]
    pub scale: u8,
    /// Leave out the grid behind the diagram.
    #[arg(long)]
    pub no_grid: bool,
}

/// A file format for pictures.
#[derive(ValueEnum, Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Format {
    /// Sharp at any size.
    #[default]
    Svg,
    /// Made of pixels.
    Png,
}

/// The name of a [`Theme`].
#[derive(ValueEnum, Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum ThemeName {
    /// Dark on light.
    #[default]
    Light,
    /// Light on dark.
    Dark,
    /// Neon on dark.
    Netrunner,
}

impl From<ThemeName> for Theme {
    fn from(name: ThemeName) -> Self {
        match name {
            ThemeName::Light => Self::Light,
            ThemeName::Dark => Self::Dark,
            ThemeName::Netrunner => Self::Netrunner,
        }
    }
}

/// Run `rhizome render`: checks the project like `rhizome check`, and draws its
/// views if it has no errors.
pub(crate) fn run_render(cli: &Cli, args: &RenderArgs, color: bool) -> i32 {
    let mut checked = check(&args.path, cli.warning_level);
    let mut files = Vec::new();
    if checked.passed()
        && let Err(err) = render(&checked, args, &mut files)
    {
        let error = Diagnostic::error(DiagnosticCode::E000, format!("{err:#}"));
        checked.diagnostics.push(error);
    }
    let results = Results {
        files: Some(files),
        ..Results::default()
    };
    report(cli, &checked.diagnostics, &results, color)
}

/// Writes a file for each view that `args` asks for, and adds its path to
/// `files`.
fn render(checked: &Checked, args: &RenderArgs, files: &mut Vec<PathBuf>) -> anyhow::Result<()> {
    let model = checked.model.as_ref().context("the project has no model")?;
    let views = views(&checked.sources)?;
    let views = chosen(&views, &args.views)?;
    fs::create_dir_all(&args.out)
        .with_context(|| format!("cannot create {}", args.out.display()))?;
    for view in views {
        let picture = draw(model, view, args)
            .with_context(|| format!("cannot draw the view `{}`", view.label))?;
        let extension = match args.format {
            Format::Svg => "svg",
            Format::Png => "png",
        };
        let file = args.out.join(format!("{}.{extension}", view.label));
        fs::write(&file, picture).with_context(|| format!("cannot write {}", file.display()))?;
        files.push(file);
    }
    Ok(())
}

/// The views in the files of a project.
fn views(sources: &[Source]) -> anyhow::Result<Vec<ViewDefinition>> {
    let mut views = Vec::new();
    for source in sources
        .iter()
        .filter(|source| is_view_source(&source.filename))
    {
        views.extend(parse_views(&source.content)?);
    }
    Ok(views)
}

/// The views with one of `labels`, or all of them when there are no labels.
fn chosen<'a>(
    views: &'a [ViewDefinition],
    labels: &[String],
) -> anyhow::Result<Vec<&'a ViewDefinition>> {
    anyhow::ensure!(!views.is_empty(), "the project has no views");
    for label in labels {
        let known: Vec<&str> = views.iter().map(|view| view.label.as_str()).collect();
        anyhow::ensure!(
            known.contains(&label.as_str()),
            "no view is called `{label}`, only `{}`",
            known.join("`, `")
        );
    }
    let is_chosen = |view: &&ViewDefinition| labels.is_empty() || labels.contains(&view.label);
    Ok(views.iter().filter(is_chosen).collect())
}

/// The file that shows `view`.
fn draw(model: &Model, view: &ViewDefinition, args: &RenderArgs) -> anyhow::Result<Vec<u8>> {
    let scene = Scene::of_view(model, view);
    let title = if view.full_name.is_empty() {
        &view.label
    } else {
        &view.full_name
    };
    let look = Look {
        theme: args.theme.into(),
        grid: !args.no_grid,
    };
    let picture = Picture::new(title, &Drawing::of(&scene), look)?;
    Ok(match args.format {
        Format::Svg => picture.svg.into_bytes(),
        Format::Png => picture.png(args.scale)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli::{Command, run};
    use clap::Parser as _;
    use rhizome_core::WarningLevel;

    const PROJECT: &str = r#"
        component "motor" { full_name = "Motor" }
        system "drone" {
          full_name = "Drone"
          instance "motor" { source = "motor" }
        }
    "#;

    /// A project with a view for each of `labels`.
    fn project(labels: &[&str]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("main.hcl"), PROJECT).unwrap();
        fs::create_dir(dir.path().join("views")).unwrap();
        for label in labels {
            let view = format!(
                "view \"{label}\" {{\n  full_name = \"View {label}\"\n  system = \"drone\"\n  \
                 node \"drone/motor\" {{\n    x = 0\n    y = 0\n  }}\n}}\n"
            );
            fs::write(dir.path().join(format!("views/{label}.hcl")), view).unwrap();
        }
        dir
    }

    /// Runs `rhizome render` on `project` and returns the exit code and what is
    /// in the directory for the files.
    fn render(project: &tempfile::TempDir, args: &[&str]) -> (i32, Vec<String>) {
        let out = project.path().join("pictures/new");
        let mut full = vec!["rhizome", "render", project.path().to_str().unwrap()];
        full.extend(["--out", out.to_str().unwrap()]);
        full.extend_from_slice(args);
        let code = run(&Cli::parse_from(full));
        let mut files: Vec<String> = fs::read_dir(&out).map_or_else(
            |_| Vec::new(),
            |entries| {
                entries
                    .map(|entry| entry.unwrap().file_name().into_string().unwrap())
                    .collect()
            },
        );
        files.sort();
        (code, files)
    }

    #[test]
    fn the_flags_have_defaults() {
        let parse = |args: &[&str]| match Cli::parse_from(args).command {
            Some(Command::Render(args)) => args,
            other => panic!("{other:?}"),
        };
        let mut expected = RenderArgs {
            path: PathBuf::from("."),
            views: vec![],
            out: PathBuf::from("."),
            format: Format::Svg,
            theme: ThemeName::Light,
            scale: 2,
            no_grid: false,
        };
        assert_eq!(parse(&["rhizome", "render"]), expected);

        expected = RenderArgs {
            path: PathBuf::from("drone"),
            views: vec!["a".to_owned(), "b".to_owned()],
            format: Format::Png,
            theme: ThemeName::Netrunner,
            no_grid: true,
            ..expected
        };
        let args =
            "rhizome render drone --view a --view b --format png --theme netrunner --no-grid";
        assert_eq!(parse(&args.split(' ').collect::<Vec<_>>()), expected);
        let none = Cli::try_parse_from(["rhizome", "render", "--scale", "0"]);
        assert!(none.is_err());
    }

    #[test]
    fn every_view_becomes_a_file() {
        let project = project(&["a", "b"]);
        let expected = (0, vec!["a.svg".to_owned(), "b.svg".to_owned()]);
        assert_eq!(render(&project, &[]), expected);
        let svg = fs::read_to_string(project.path().join("pictures/new/b.svg")).unwrap();
        assert!(svg.contains("<title>View b</title>"));
        assert!(svg.contains(r#"aria-label="motor""#));
        assert!(svg.contains("grid-light"));
        // A second time, over the files that are there.
        let expected = (0, expected.1);
        assert_eq!(render(&project, &["--theme", "dark"]), expected);
        let svg = fs::read_to_string(project.path().join("pictures/new/b.svg")).unwrap();
        assert!(svg.contains("grid-dark"));
    }

    #[test]
    fn one_view_can_be_chosen() {
        let project = project(&["a", "b", "c"]);
        let expected = (0, vec!["b.svg".to_owned()]);
        assert_eq!(render(&project, &["--view", "b"]), expected);

        let checked = check(project.path(), WarningLevel::Component);
        let views = views(&checked.sources).unwrap();
        let error = chosen(&views, &["b".to_owned(), "x".to_owned()]).unwrap_err();
        assert_eq!(
            error.to_string(),
            "no view is called `x`, only `a`, `b`, `c`"
        );
        assert_eq!(render(&project, &["--view", "x"]).0, 1);
    }

    #[test]
    fn a_view_can_be_a_png() {
        let project = project(&["a"]);
        let expected = (0, vec!["a.png".to_owned()]);
        let args = ["--format", "png", "--scale", "3", "--no-grid"];
        assert_eq!(render(&project, &args), expected);
        let png = fs::read(project.path().join("pictures/new/a.png")).unwrap();
        assert!(png.starts_with(b"\x89PNG\r\n"));
        // The box is 100 wide. The picture has 45 more on either side.
        assert_eq!(png[16..20], (3_u32 * 190).to_be_bytes());
    }

    #[test]
    fn nothing_is_written_for_a_project_with_errors_or_without_views() {
        let nothing = (1, Vec::new());
        assert_eq!(render(&project(&[]), &[]), nothing);
        let broken = project(&["a"]);
        fs::write(broken.path().join("main.hcl"), "component {").unwrap();
        assert_eq!(render(&broken, &[]), nothing);
        let renamed = project(&["a", "b"]);
        let views = renamed.path().join("views");
        fs::rename(views.join("a.hcl"), views.join("c.hcl")).unwrap();
        assert_eq!(render(&renamed, &[]), nothing);
        let empty = tempfile::tempdir().unwrap();
        assert_eq!(render(&empty, &[]), nothing);
    }
}
