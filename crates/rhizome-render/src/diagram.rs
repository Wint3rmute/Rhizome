//! The pictures a project can be asked for by name: a view, or the breakdown of
//! a connection.

use crate::{Breakdown, Scene};
use rhizome_core::{
    Connection, ConnectionId, Model, Source, ViewDefinition, ViewParseError, is_view_source,
    parse_views,
};

/// Why there is no diagram of that name.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[error("{0}")]
pub struct DiagramError(String);

/// A view or a breakdown.
#[derive(Debug)]
pub struct Diagram<'a> {
    /// Its name.
    pub label: &'a str,
    /// The title of the picture.
    pub title: &'a str,
    /// What to draw.
    pub scene: Scene,
}

impl<'a> Diagram<'a> {
    /// What `view` shows of `model`.
    #[must_use]
    pub fn of_view(model: &Model, view: &'a ViewDefinition) -> Self {
        Self {
            label: &view.label,
            title: title(&view.full_name, &view.label),
            scene: Scene::of_view(model, view),
        }
    }

    /// The breakdown, as the web app shows it at first, of the connection that
    /// `name` is the label or the whole path of. With a label, one in a system
    /// comes before those in reusable components, as in the web app.
    ///
    /// # Errors
    /// Fails if no connection or more than one has this name, or if it has no
    /// breakdown.
    pub fn of_connection(model: &'a Model, name: &str) -> Result<Self, DiagramError> {
        let id = find_connection(model, name)?;
        let unknown = || DiagramError(format!("cannot follow the connection `{name}`"));
        let connection = model.connection(id).ok_or_else(unknown)?;
        let label = &connection.label;
        if connection.is_delegation {
            return Err(DiagramError(format!(
                "`{label}` delegates a port inside its component, so it has no breakdown"
            )));
        }
        let breakdown = Breakdown::new(model, id);
        let scene = breakdown.and_then(|all| all.scene(all.first_blocker(), usize::MAX));
        Ok(Self {
            label,
            title: title(&connection.full_name, label),
            scene: scene.ok_or_else(unknown)?,
        })
    }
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
///
/// # Errors
/// Fails if a view file can't be parsed.
pub fn views(sources: &[Source]) -> Result<Vec<ViewDefinition>, ViewParseError> {
    let mut views = Vec::new();
    for source in sources
        .iter()
        .filter(|source| is_view_source(&source.filename))
    {
        views.extend(parse_views(&source.content)?);
    }
    Ok(views)
}

/// The view with `label`.
///
/// # Errors
/// Fails if there is none, naming the views there are.
pub fn find_view<'a>(
    views: &'a [ViewDefinition],
    label: &str,
) -> Result<&'a ViewDefinition, DiagramError> {
    if views.is_empty() {
        return Err(DiagramError("the project has no views".to_owned()));
    }
    views
        .iter()
        .find(|view| view.label == label)
        .ok_or_else(|| {
            let known: Vec<&str> = views.iter().map(|view| view.label.as_str()).collect();
            DiagramError(format!(
                "no view is called `{label}`, only `{}`",
                known.join("`, `")
            ))
        })
}

/// The connection that `name` is the label or the whole path of. With a label,
/// one in a system comes before those in reusable components.
///
/// # Errors
/// Fails if no connection or more than one has this name.
pub fn find_connection(model: &Model, name: &str) -> Result<ConnectionId, DiagramError> {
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
    let message = match (&named[..], root) {
        ([(id, ..)], _) => return Ok(*id),
        ([], _) => format!("no connection is called `{name}`"),
        (_, Some(root)) => format!(
            "`{name}` is a connection in the system `{root}` and another in the component \
             `{root}`: rename one of these two"
        ),
        (_, None) => {
            let paths: Vec<&str> = named.iter().map(|(_, _, path)| *path).collect();
            format!(
                "several connections are called `{name}`, choose one of `{}`",
                paths.join("`, `")
            )
        }
    };
    Err(DiagramError(message))
}

/// Whether a connection is in a system, and not in a reusable component.
fn is_placed(model: &Model, connection: &Connection) -> bool {
    model.system_of(connection.from.component).is_some()
}
