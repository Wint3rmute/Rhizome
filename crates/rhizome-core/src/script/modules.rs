//! What a script can `import`: the project's own files under `scripts/`, by a
//! relative path, as in a browser.

use std::collections::BTreeMap;
use std::rc::Rc;

use rquickjs::loader::{ImportAttributes, Loader, Resolver};
use rquickjs::module::Declared;
use rquickjs::{Ctx, Error, Exception, Module};

use crate::{Source, is_script_module};

/// The files under `scripts/`, by path. A module has its path as its name, so
/// one that is imported twice is evaluated once.
#[derive(Clone)]
pub(super) struct Modules(Rc<BTreeMap<String, String>>);

impl Modules {
    pub(super) fn new(sources: &[Source]) -> Self {
        let files = sources
            .iter()
            .filter(|source| is_script_module(&source.filename));
        Self(Rc::new(
            files
                .map(|source| (source.filename.clone(), source.content.clone()))
                .collect(),
        ))
    }

    /// The module `name` that the module `base` imports, or why there is none.
    fn find(&self, base: &str, name: &str) -> Result<String, String> {
        if !name.starts_with("./") && !name.starts_with("../") {
            return Err(format!(
                "cannot import `{name}`: a script can only import files of the project's \
                 `scripts/` folder, by a relative path such as \"./lib/units.js\""
            ));
        }
        let path = join(base, name);
        if self.0.contains_key(&path) {
            return Ok(path);
        }
        let hint = if self.0.contains_key(&format!("{path}.js")) {
            format!(": did you mean \"{name}.js\"?")
        } else {
            String::new()
        };
        Err(format!(
            "cannot import `{name}`: there is no script file `{path}`{hint}"
        ))
    }

    /// The innermost place in a stack trace that is in one of the files
    /// (`at total (scripts/lib/units.js:3:7)`): its file and line.
    pub(super) fn place_in(&self, stack: &str) -> Option<(String, u32)> {
        stack.lines().find_map(|frame| {
            let place = frame.trim_end().trim_end_matches(')');
            let start = place.rfind('(').map_or_else(
                || place.trim_start().strip_prefix("at "),
                |open| place.get(open.saturating_add(1)..),
            )?;
            let mut parts = start.rsplitn(3, ':');
            let (last, middle, first) = (parts.next()?, parts.next()?, parts.next());
            // The column is missing where the engine does not know it.
            let (file, line) = first.map_or((middle, last), |file| (file, middle));
            Some((self.0.get_key_value(file)?.0.clone(), line.parse().ok()?))
        })
    }

    /// The line of `base` that names the module `name`. The engine does not say
    /// where an `import` is that it cannot follow.
    fn line_naming(&self, base: &str, name: &str) -> Option<usize> {
        let quoted = ['"', '\'', '`'].map(|quote| format!("{quote}{name}{quote}"));
        let mut lines = (1..).zip(self.0.get(base)?.lines());
        lines
            .find(|(_, line)| quoted.iter().any(|name| line.contains(name)))
            .map(|(number, _)| number)
    }
}

/// `name`, relative to the folder of the file `base`. What leads out of the
/// project stays at its root, as in a URL.
fn join(base: &str, name: &str) -> String {
    let mut path: Vec<&str> = base.split('/').collect();
    path.pop();
    for part in name.split('/') {
        match part {
            "." => {}
            ".." => {
                path.pop();
            }
            part => path.push(part),
        }
    }
    path.join("/")
}

impl Resolver for Modules {
    fn resolve<'js>(
        &mut self,
        ctx: &Ctx<'js>,
        base: &str,
        name: &str,
        _attributes: Option<ImportAttributes<'js>>,
    ) -> rquickjs::Result<String> {
        self.find(base, name).or_else(|message| {
            let exception = Exception::from_message(ctx.clone(), &message)?;
            if let Some(line) = self.line_naming(base, name) {
                exception.set("stack", format!("    at {base}:{line}:1"))?;
            }
            Err(exception.throw())
        })
    }
}

impl Loader for Modules {
    fn load<'js>(
        &mut self,
        ctx: &Ctx<'js>,
        name: &str,
        _attributes: Option<ImportAttributes<'js>>,
    ) -> rquickjs::Result<Module<'js, Declared>> {
        let source = self.0.get(name).ok_or_else(|| Error::new_loading(name))?;
        Module::declare(ctx.clone(), name, source.as_str())
    }
}
