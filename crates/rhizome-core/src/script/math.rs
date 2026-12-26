//! The math functions behind a script's `Math` and `**`.
//!
//! `QuickJS` calls the platform's C library for these, and C libraries differ
//! in the last digit: glibc's `sinh` disagrees with the one in WebAssembly for
//! every fifth number. These definitions take the place of the platform's when
//! a binary is linked, so scripts compute with the same code everywhere. The
//! whole binary uses them then, Rust's `f64::powf` and `f64::sin` included.
//!
//! What is not here (`sqrt`, `floor`, `%`) has one right answer, which every
//! platform gives.

macro_rules! same_everywhere {
    ($($name:ident($($arg:ident),+);)+) => {
        $(
            // SAFETY: has the signature and the meaning of the C function.
            #[unsafe(no_mangle)]
            extern "C" fn $name($($arg: f64),+) -> f64 {
                libm::$name($($arg),+)
            }
        )+
    };
}

same_everywhere! {
    acos(x);
    acosh(x);
    asin(x);
    asinh(x);
    atan(x);
    atan2(y, x);
    atanh(x);
    cbrt(x);
    cos(x);
    cosh(x);
    exp(x);
    expm1(x);
    hypot(x, y);
    log(x);
    log10(x);
    log1p(x);
    log2(x);
    pow(x, y);
    sin(x);
    sinh(x);
    tan(x);
    tanh(x);
}
