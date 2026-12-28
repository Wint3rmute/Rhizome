//! `rhizome render`: views and connection breakdowns as SVG or PNG files.

use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;

use anyhow::Context as _;
use clap::{Args, ValueEnum};
use rhizome_core::{
    ComponentParent, Connection, ConnectionId, Diagnostic, DiagnosticCode, Model, Source,
    ViewDefinition, is_view_source, parse_views,
};
use rhizome_render::{Breakdown, Drawing, Look, Picture, Scene, Theme};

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
    /// Draw the breakdown of the connection with this label. Can be given
    /// several times. Views are then only drawn for each --view.
    #[arg(long = "connection", value_name = "LABEL")]
    pub connections: Vec<String>,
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

/// Run `rhizome render`: checks the project like `rhizome check`, and draws what
/// `args` asks for if it has no errors.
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

/// A view or a breakdown.
struct Diagram<'a> {
    /// Its name, which its file has too.
    label: &'a str,
    /// The title of the picture.
    title: &'a str,
    /// What to draw.
    scene: Scene,
}

/// Writes a file for each diagram that `args` asks for, and adds its path to
/// `files`.
fn render(checked: &Checked, args: &RenderArgs, files: &mut Vec<PathBuf>) -> anyhow::Result<()> {
    let model = checked.model.as_ref().context("the project has no model")?;
    let views = views(&checked.sources)?;
    let diagrams = diagrams(model, &views, args)?;
    fs::create_dir_all(&args.out)
        .with_context(|| format!("cannot create {}", args.out.display()))?;
    for diagram in &diagrams {
        let label = diagram.label;
        let picture = draw(diagram, args).with_context(|| format!("cannot draw `{label}`"))?;
        let extension = match args.format {
            Format::Svg => "svg",
            Format::Png => "png",
        };
        let file = args.out.join(format!("{label}.{extension}"));
        fs::write(&file, picture).with_context(|| format!("cannot write {}", file.display()))?;
        files.push(file);
    }
    Ok(())
}

/// What `args` asks for. No two of the diagrams have the same label.
fn diagrams<'a>(
    model: &'a Model,
    views: &'a [ViewDefinition],
    args: &RenderArgs,
) -> anyhow::Result<Vec<Diagram<'a>>> {
    let mut diagrams = Vec::new();
    if args.connections.is_empty() || !args.views.is_empty() {
        diagrams.extend(chosen(views, &args.views)?.into_iter().map(|view| Diagram {
            label: &view.label,
            title: title(&view.full_name, &view.label),
            scene: Scene::of_view(model, view),
        }));
    }
    let mut connections: Vec<ConnectionId> = Vec::new();
    for name in &args.connections {
        let id = connection(model, name)?;
        if !connections.contains(&id) {
            connections.push(id);
            diagrams.push(breakdown(model, id)?);
        }
    }
    let mut labels = HashSet::new();
    for Diagram { label, .. } in &diagrams {
        anyhow::ensure!(
            labels.insert(*label),
            "two pictures would be called `{label}`: draw them with a different --out each"
        );
    }
    Ok(diagrams)
}

/// The full name of something, or its label if it has none.
const fn title<'a>(full_name: &'a str, label: &'a str) -> &'a str {
    if full_name.is_empty() {
        label
    } else {
        full_name
    }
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

/// The connection that `name` is the label or the whole path of. With a label, one
/// in a system comes before those in reusable components, as in the web app.
fn connection(model: &Model, name: &str) -> anyhow::Result<ConnectionId> {
    let paths = model.connection_addresses();
    let connections = (0..).map(ConnectionId).zip(&model.connections).zip(&paths);
    let mut named: Vec<(ConnectionId, &Connection, &str)> = connections
        .map(|((id, connection), path)| (id, connection, path.as_str()))
        .filter(|(_, connection, path)| connection.label == name || *path == name)
        .collect();
    // No label has a slash.
    let root = name.split_once('/').map(|(root, _)| root);
    if root.is_none()
        && named
            .iter()
            .any(|(_, connection, _)| is_placed(model, connection))
    {
        named.retain(|(_, connection, _)| is_placed(model, connection));
    }
    match (&named[..], root) {
        ([], _) => anyhow::bail!("no connection is called `{name}`"),
        ([(id, ..)], _) => Ok(*id),
        (_, Some(root)) => anyhow::bail!(
            "`{name}` is a connection in the system `{root}` and another in the component \
             `{root}`: rename one of these two"
        ),
        (_, None) => {
            let paths: Vec<&str> = named.iter().map(|(_, _, path)| *path).collect();
            anyhow::bail!(
                "several connections are called `{name}`, choose one of `{}`",
                paths.join("`, `")
            )
        }
    }
}

/// Whether a connection is in a system, and not in a reusable component.
fn is_placed(model: &Model, connection: &Connection) -> bool {
    let parent = |id| model.component(id).and_then(|component| component.parent);
    let mut current = parent(connection.from.component);
    while let Some(ComponentParent::Component(id)) = current {
        current = parent(id);
    }
    current.is_some()
}

/// The breakdown of a connection, as the web app shows it at first.
fn breakdown(model: &Model, id: ConnectionId) -> anyhow::Result<Diagram<'_>> {
    let connection = model.connection(id).context("no such connection")?;
    let label = &connection.label;
    anyhow::ensure!(
        !connection.is_delegation,
        "`{label}` delegates a port inside its component, so it has no breakdown"
    );
    let breakdown = Breakdown::new(model, id);
    let scene = breakdown.and_then(|all| all.scene(all.first_blocker(), usize::MAX));
    Ok(Diagram {
        label,
        title: title(&connection.full_name, label),
        scene: scene.with_context(|| format!("cannot follow the connection `{label}`"))?,
    })
}

/// The file that shows `diagram`.
fn draw(diagram: &Diagram<'_>, args: &RenderArgs) -> anyhow::Result<Vec<u8>> {
    let look = Look {
        theme: args.theme.into(),
        grid: !args.no_grid,
    };
    let picture = Picture::new(diagram.title, &Drawing::of(&diagram.scene)?, look)?;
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

    fn parse(args: &[&str]) -> RenderArgs {
        match Cli::parse_from(args).command {
            Some(Command::Render(args)) => args,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn the_flags_have_defaults() {
        let mut expected = RenderArgs {
            path: PathBuf::from("."),
            views: vec![],
            connections: vec![],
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
            connections: vec!["c".to_owned()],
            format: Format::Png,
            theme: ThemeName::Netrunner,
            no_grid: true,
            ..expected
        };
        let args = "rhizome render drone --view a --view b --connection c \
                    --format png --theme netrunner --no-grid";
        assert_eq!(
            parse(&args.split_whitespace().collect::<Vec<_>>()),
            expected
        );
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

    /// Two boards in a drone, and a connection inside each.
    const CONNECTIONS: &str = r#"
        component "chip" {
          port "power" {}
          port "input" {}
        }
        component "board" {
          port "input" { external = true }
          instance "a" { source = "chip" }
          instance "b" { source = "chip" }
          connection "rail" {
            from = "a/power"
            to = "b/power"
          }
          connection "inlet" {
            from = "./input"
            to = "a/input"
          }
        }
        component "spare" {
          instance "a" { source = "chip" }
          instance "b" { source = "chip" }
          connection "link" {
            from = "a/power"
            to = "b/power"
          }
        }
        system "drone" {
          instance "left" { source = "board" }
          instance "right" { source = "board" }
          instance "motor" { source = "chip" }
          connection "cable" {
            full_name = "Power cable"
            from = "left/a/power"
            to = "right/b/power"
            realized_by = ["bridge", "right/rail"]
          }
          connection "bridge" {
            from = "left/a/power"
            to = "right/a/power"
          }
        }
    "#;

    #[test]
    fn a_connection_becomes_a_file() {
        let project = project(&["a"]);
        fs::write(project.path().join("main.hcl"), CONNECTIONS).unwrap();
        let expected = (0, vec!["cable.svg".to_owned()]);
        // The same connection twice.
        let args = ["--connection", "cable", "--connection", "drone/cable"];
        assert_eq!(render(&project, &args), expected);
        let svg = fs::read_to_string(project.path().join("pictures/new/cable.svg")).unwrap();
        assert!(svg.contains("<title>Power cable</title>"));
        for name in ["left/a", "right/a", "right/b", "cable", "bridge", "rail"] {
            assert!(svg.contains(&format!(r#"aria-label="{name}""#)), "{name}");
        }
        let bridge = "bridge · No protocol · drone/left/a/power → drone/right/a/power";
        assert!(svg.contains(&format!("<title>{bridge}</title>")));

        let files = ["a.svg", "cable.svg", "rail.svg"].map(ToOwned::to_owned);
        let args = ["--view", "a", "--connection", "drone/left/rail"];
        assert_eq!(render(&project, &args), (0, files.to_vec()));
    }

    fn compile(main: &str) -> Model {
        let sources = [Source {
            filename: "main.hcl".to_owned(),
            content: main.to_owned(),
        }];
        rhizome_core::compile(&sources).model.unwrap()
    }

    #[test]
    fn a_connection_is_found_by_its_label_or_path() {
        let model = compile(CONNECTIONS);
        let paths = model.connection_addresses();
        let find = |name| match connection(&model, name) {
            Ok(id) => paths[id.0].clone(),
            Err(error) => error.to_string(),
        };
        for path in ["drone/cable", "drone/left/rail", "board/rail", "spare/link"] {
            assert_eq!(find(path), path);
        }
        assert_eq!(find("cable"), "drone/cable");
        // One in a reusable component, when there is no other.
        assert_eq!(find("link"), "spare/link");
        assert_eq!(
            find("rail"),
            "several connections are called `rail`, \
             choose one of `drone/left/rail`, `drone/right/rail`"
        );
        assert_eq!(find("left/rail"), "no connection is called `left/rail`");
    }

    #[test]
    fn a_path_can_be_that_of_two_connections() {
        // A system and a component can have the same label.
        let main = CONNECTIONS.replace("\"spare\"", "\"drone\"");
        let model = compile(&main.replace("\"link\"", "\"cable\""));
        let error = connection(&model, "drone/cable").unwrap_err();
        assert_eq!(
            error.to_string(),
            "`drone/cable` is a connection in the system `drone` and another in \
             the component `drone`: rename one of these two"
        );
        // The label alone means the one in the system.
        let cable = connection(&model, "cable").unwrap();
        assert!(is_placed(&model, model.connection(cable).unwrap()));
        assert!(connection(&model, "drone/bridge").is_ok());
    }

    #[test]
    fn nothing_is_written_when_a_label_is_wrong() {
        let project = project(&["cable"]);
        fs::write(project.path().join("main.hcl"), CONNECTIONS).unwrap();
        let checked = check(project.path(), WarningLevel::Component);
        let model = checked.model.as_ref().unwrap();
        let views = views(&checked.sources).unwrap();
        for (flags, message) in [
            (
                "--connection cable --connection x",
                "no connection is called `x`",
            ),
            (
                "--connection cable --view x",
                "no view is called `x`, only `cable`",
            ),
            (
                "--connection drone/left/inlet",
                "`inlet` delegates a port inside its component, so it has no breakdown",
            ),
            (
                "--connection drone/left/rail --connection drone/right/rail",
                "two pictures would be called `rail`: draw them with a different --out each",
            ),
            (
                "--connection cable --view cable",
                "two pictures would be called `cable`: draw them with a different --out each",
            ),
        ] {
            let flags: Vec<&str> = flags.split(' ').collect();
            let args = parse(&[&["rhizome", "render"], &flags[..]].concat());
            let error = diagrams(model, &views, &args).err().unwrap();
            assert_eq!(error.to_string(), message);
            assert_eq!(render(&project, &flags), (1, Vec::new()), "{message}");
        }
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
