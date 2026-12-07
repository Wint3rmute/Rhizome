use std::process::ExitCode;

// The web server hands allocations between Tokio worker threads; glibc malloc
// contends heavily on cross-thread frees, jemalloc does not.
// https://dial9-rs.github.io/blog/allocator-contention-in-a-tokio-service/
#[cfg(not(target_env = "msvc"))]
#[global_allocator]
static GLOBAL: tikv_jemallocator::Jemalloc = tikv_jemallocator::Jemalloc;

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
        "info"
    } else {
        "warn"
    };
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new(default_level)),
        )
        .with_writer(std::io::stderr)
        .init();
    let code = rhizome_cli::cli::run(&args);
    // `run` returns i32 but process exit codes are u8; values above 255 are
    // truncated the same way the OS would truncate them.
    ExitCode::from(u8::try_from(code).unwrap_or(u8::MAX))
}
