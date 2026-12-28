//! Makes the fonts that text is laid out with where nothing draws it. Part of
//! the build script, and of the crate's tests.

/// The tables that say which letters a font has, how wide they are and how they
/// go together.
const TABLES: [&[u8]; 14] = [
    b"GDEF", b"GPOS", b"GSUB", b"HVAR", b"MVAR", b"OS/2", b"avar", b"cmap", b"fvar", b"head",
    b"hhea", b"hmtx", b"maxp", b"post",
];
/// Length of a font's header, and of its entry for each table.
const HEADER: usize = 12;
const ENTRY: usize = 16;

/// A TrueType font without the shapes and names of its letters, or `None` if
/// `font` is none. Text set in it goes to the same places.
pub(crate) fn without_shapes(font: &[u8]) -> Option<Vec<u8>> {
    let count = number(font.get(4..6)?)?;
    let (entries, _) = font.get(HEADER..)?.as_chunks::<ENTRY>();
    let mut tables = Vec::new();
    for entry in entries.iter().take(count) {
        let (name, checksum) = (entry.get(..4)?, entry.get(4..8)?);
        if !TABLES.contains(&name) {
            continue;
        }
        let start = number(entry.get(8..12)?)?;
        let length = number(entry.get(12..)?)?;
        let mut table = font.get(start..start.checked_add(length)?)?.to_vec();
        if name == b"post" {
            // Version 3 ends before the names.
            table = [&[0, 3, 0, 0], table.get(4..32)?].concat();
        }
        tables.push((name, checksum, table));
    }

    let mut start = HEADER.checked_add(ENTRY.checked_mul(tables.len())?)?;
    let mut entries = Vec::new();
    let mut contents = Vec::new();
    for (name, checksum, mut table) in tables {
        entries.extend_from_slice(name);
        entries.extend_from_slice(checksum);
        for number in [start, table.len()] {
            entries.extend(u32::try_from(number).ok()?.to_be_bytes());
        }
        table.resize(table.len().next_multiple_of(4), 0);
        start = start.checked_add(table.len())?;
        contents.append(&mut table);
    }
    let count = u16::try_from(entries.len().checked_div(ENTRY)?).ok()?;
    // Zeros where an old way to search the entries has its numbers.
    let header = [font.get(..4)?, &count.to_be_bytes(), &[0; 6]].concat();
    Some([header, entries, contents].concat())
}

/// The number that `bytes` stand for, highest first.
fn number(bytes: &[u8]) -> Option<usize> {
    bytes.iter().try_fold(0_usize, |number, byte| {
        number.checked_mul(256)?.checked_add(usize::from(*byte))
    })
}
