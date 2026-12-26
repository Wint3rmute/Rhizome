//! The memory a script may take.
//!
//! `QuickJS` has a limit of its own, but does not tell when a script reached
//! it. Where the engine queues the next step of a promise, it drops the error:
//! the rest of the script would not run, and it would seem to have passed. In
//! WebAssembly the limit also misses large blocks, since the C library cannot
//! tell their size. Rust's allocator can.

use std::cell::Cell;
use std::rc::Rc;

use rquickjs::allocator::{Allocator, RustAllocator};

/// How much memory the engine has taken, and how much it may.
pub(super) struct Memory {
    taken: Cell<usize>,
    limit: Cell<usize>,
    exceeded: Cell<bool>,
}

impl Memory {
    /// Without a limit, until [`Self::allow`] sets one.
    pub(super) fn new() -> Rc<Self> {
        Rc::new(Self {
            taken: Cell::new(0),
            limit: Cell::new(usize::MAX),
            exceeded: Cell::new(false),
        })
    }

    /// Allows `bytes` on top of what is taken now.
    pub(super) fn allow(&self, bytes: usize) {
        self.limit.set(self.taken.get().saturating_add(bytes));
    }

    /// Whether the engine asked for more than it may take.
    pub(super) const fn exceeded(&self) -> bool {
        self.exceeded.get()
    }

    /// The block `allocate` returns in place of one of `before` bytes, unless
    /// `bytes` are too many.
    fn swap(&self, before: usize, bytes: usize, allocate: impl FnOnce() -> *mut u8) -> *mut u8 {
        let others = self.taken.get().saturating_sub(before);
        if others.saturating_add(bytes) > self.limit.get() {
            self.exceeded.set(true);
            return std::ptr::null_mut();
        }
        let block = allocate();
        if !block.is_null() {
            // SAFETY: `block` comes from `RustAllocator`.
            let bytes = unsafe { RustAllocator::usable_size(block) };
            self.taken.set(others.saturating_add(bytes));
        }
        block
    }
}

/// Rust's allocator within the limit of a [`Memory`].
pub(super) struct Limited(pub(super) Rc<Memory>);

// SAFETY: every block comes from `RustAllocator` and goes back to it.
unsafe impl Allocator for Limited {
    fn alloc(&mut self, size: usize) -> *mut u8 {
        self.0.swap(0, size, || RustAllocator.alloc(size))
    }

    fn calloc(&mut self, count: usize, size: usize) -> *mut u8 {
        let bytes = count.saturating_mul(size);
        self.0.swap(0, bytes, || RustAllocator.calloc(count, size))
    }

    unsafe fn dealloc(&mut self, block: *mut u8) {
        // SAFETY: the engine only frees what it got from here.
        let bytes = unsafe { RustAllocator::usable_size(block) };
        let Self(memory) = self;
        memory.taken.set(memory.taken.get().saturating_sub(bytes));
        // SAFETY: as above.
        unsafe { RustAllocator.dealloc(block) }
    }

    unsafe fn realloc(&mut self, block: *mut u8, size: usize) -> *mut u8 {
        // SAFETY: as above.
        let before = unsafe { RustAllocator::usable_size(block) };
        self.0.swap(before, size, || {
            // SAFETY: as above.
            unsafe { RustAllocator.realloc(block, size) }
        })
    }

    unsafe fn usable_size(block: *mut u8) -> usize {
        // SAFETY: as above.
        unsafe { RustAllocator::usable_size(block) }
    }
}
