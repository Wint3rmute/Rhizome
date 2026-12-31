use std::process::ExitCode;

use tracing_subscriber::filter::{LevelFilter, Targets};
use tracing_subscriber::layer::SubscriberExt as _;
use tracing_subscriber::util::SubscriberInitExt as _;

fn main() -> ExitCode {
    use clap::Parser as _;
    // Bare `rhizome` with no arguments shows help, just like `rhizome --help`.
    // (Clap's `arg_required_else_help` would exit 2 on stderr; delegating to
    // `--help` keeps the exact stdout output and exit 0.)
    if std::env::args_os().len() == 1 {
        let _ = rhizome_cli::cli::Cli::parse_from(["rhizome", "--help"]);
        return ExitCode::SUCCESS;
    }
    let args = rhizome_cli::cli::Cli::parse();
    // `web` defaults to `info` (matching the old rhizome-server binary);
    // everything else defaults to `warn`.
    let default_level = if matches!(args.command, Some(rhizome_cli::cli::Command::Web { .. })) {
        LevelFilter::INFO
    } else {
        LevelFilter::WARN
    };
    tracing_subscriber::registry()
        .with(tracing_subscriber::fmt::layer().with_writer(std::io::stderr))
        .with(log_filter(std::env::var("RUST_LOG").ok(), default_level))
        .init();
    let code = rhizome_cli::cli::run(&args);
    // `run` returns i32 but process exit codes are u8; values above 255 are
    // truncated the same way the OS would truncate them.
    ExitCode::from(u8::try_from(code).unwrap_or(u8::MAX))
}

/// What `RUST_LOG` asks to have logged, as levels and `target=level` pairs.
/// `default` if it is unset, empty or not in that form.
fn log_filter(rust_log: Option<String>, default: LevelFilter) -> Targets {
    rust_log
        .filter(|value| !value.is_empty())
        .and_then(|value| value.parse().ok())
        .unwrap_or_else(|| Targets::new().with_default(default))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tracing::Level;

    #[test]
    fn rust_log_sets_levels_by_target() {
        let rust_log = Some("warn,rhizome_server=debug".to_owned());
        let filter = log_filter(rust_log, LevelFilter::INFO);
        assert!(filter.would_enable("rhizome_server::server", &Level::DEBUG));
        assert!(filter.would_enable("rhizome_core", &Level::WARN));
        assert!(!filter.would_enable("rhizome_core", &Level::INFO));
    }

    #[test]
    fn rust_log_falls_back_to_the_default() {
        for rust_log in [None, Some(""), Some("a=b=c")] {
            let filter = log_filter(rust_log.map(str::to_owned), LevelFilter::WARN);
            assert!(
                filter.would_enable("rhizome_core", &Level::WARN),
                "{rust_log:?}"
            );
            assert!(
                !filter.would_enable("rhizome_core", &Level::INFO),
                "{rust_log:?}"
            );
        }
    }
}
