//! Reading notes: one note, a prefetched batch, and the cr note of a tip (split from notes.rs, E-MODSPLIT.W2).

use crate::notes::*;
use crate::{git, git_raw, ok_bytes, ok_text};
use std::path::Path;

/// The one refusal of a waiver over a cr note that cannot be read, whichever writer meets it.
pub(crate) fn unreadable(t: &str, why: &str) -> (String, String) {
    (
        format!("the cr note on {t} is unreadable ({why}); a waiver never overwrites a note it cannot read"),
        "repair that note in place, or run a new review on the tip, then waive again".to_string(),
    )
}

/// The `kind` note on `rev` as stored, unparsed: `Ok(None)` only when there is none (`notes list`
/// exits 1). Any other failure, of the listing or of reading the blob it names, is an error, never
/// "no note". Read through plumbing only - `notes list` names the note's blob, `cat-file blob` prints
/// its bytes - so no display config (`log.*`, `i18n.*`, `format.*`) can re-encode, decorate or drop it.
pub(crate) fn raw(repo: &Path, kind: &str, rev: &str) -> Result<Option<String>, String> {
    if let Some(read) = prefetched(repo, kind, rev) {
        return Ok(read);
    }
    let list = ["notes", &format!("--ref={kind}"), "list", rev];
    let o = git_raw(repo, &list, None)?;
    if o.status.code() == Some(1) {
        return Ok(None);
    }
    let blob = ok_text(&list, o)?;
    let body = git_raw(repo, &["cat-file", "blob", &blob], None)?;
    if !body.status.success() {
        return Err(format!("the {kind} note on {rev} names blob {blob}, which git cannot print: {}", String::from_utf8_lossy(&body.stderr).trim()));
    }
    String::from_utf8(body.stdout).map(Some).map_err(|_| format!("the {kind} note on {rev} is not UTF-8"))
}

/// Notes read ahead by `prefetch`, for this run: (repo, kind, commit) -> the note as `raw` gives it.
/// Every note write must clear it (`forget_ahead`): `store` and `store_all` are keel's only note
/// writers, and the test `only_store_and_store_all_write_notes` fails on a new one.
pub(crate) type Ahead = std::collections::HashMap<(std::path::PathBuf, String, String), Option<String>>;
pub(crate) static AHEAD: std::sync::LazyLock<std::sync::Mutex<Ahead>> = std::sync::LazyLock::new(Default::default);

/// A note `prefetch` already read, or `None` when it did not (then `raw` asks git).
pub(crate) fn prefetched(repo: &Path, kind: &str, rev: &str) -> Option<Option<String>> {
    let ahead = AHEAD.lock().unwrap_or_else(|e| e.into_inner());
    ahead.get(&(repo.to_path_buf(), kind.to_string(), rev.to_string())).cloned()
}

/// Read the `kinds` notes of every commit in `commits` (full ids) ahead, so `raw` answers them without
/// git (E-CHECKFAST.W3, B26: the epic walk read each note with two git runs). One `notes list` per
/// kind and one `cat-file --batch` for every body, as `cr_line` reads the cr notes. Only what was read
/// cleanly is kept: a note that cannot be listed or printed is left to `raw`, which names the failure
/// as before. Any note this run writes drops what was read (`forget_ahead`).
pub(crate) fn prefetch(repo: &Path, kinds: &[&str], commits: &[&str]) {
    let wanted: std::collections::HashSet<&str> = commits.iter().copied().filter(|c| is_full_id(c)).collect();
    if wanted.is_empty() {
        return;
    }
    let mut found: Vec<(&str, String, String)> = vec![]; // kind, commit, blob
    let mut none: Vec<(&str, String)> = vec![];
    for kind in kinds {
        let Ok(blobs) = note_blobs(repo, kind) else { continue };
        for c in &wanted {
            match blobs.get(*c) {
                Some(b) => found.push((kind, c.to_string(), b.clone())),
                None => none.push((kind, c.to_string())),
            }
        }
    }
    let mut ahead = AHEAD.lock().unwrap_or_else(|e| e.into_inner());
    for (kind, c) in none {
        ahead.insert((repo.to_path_buf(), kind.to_string(), c), None);
    }
    let blobs: Vec<&str> = found.iter().map(|(_, _, b)| b.as_str()).collect();
    let Ok(bodies) = read_blobs(repo, &blobs) else { return };
    for ((kind, c, _), body) in found.into_iter().zip(bodies) {
        if let Ok(body) = body {
            ahead.insert((repo.to_path_buf(), kind.to_string(), c), Some(body));
        }
    }
}

/// Every `kind` note in the repo, as commit -> the note's blob: one `git notes list`.
pub(crate) fn note_blobs(repo: &Path, kind: &str) -> Result<std::collections::HashMap<String, String>, String> {
    let listed = git(repo, &["notes", &format!("--ref={kind}"), "list"], &[])?;
    Ok(listed.lines().filter_map(|l| l.split_once(' ')).map(|(blob, commit)| (commit.to_string(), blob.to_string())).collect())
}

/// The text of each blob in `blobs`, in order, or why git cannot print it: one `cat-file --batch`,
/// none when `blobs` is empty. Plumbing only, so no display config changes a note.
pub(crate) fn read_blobs(repo: &Path, blobs: &[&str]) -> Result<Vec<Result<String, String>>, String> {
    if blobs.is_empty() {
        return Ok(vec![]);
    }
    let input: String = blobs.iter().map(|b| format!("{b}\n")).collect();
    let args = ["cat-file", "--batch"];
    let out = ok_bytes(&args, git_raw(repo, &args, Some(input.as_bytes()))?)?;
    Ok(parse_batch(&out, blobs.len()))
}

/// Drop every note read ahead: called by each note writer, so no read in this run is stale.
pub(crate) fn forget_ahead() {
    AHEAD.lock().unwrap_or_else(|e| e.into_inner()).clear();
}

pub(crate) fn cr_raw(repo: &Path, rev: &str) -> Result<Option<String>, String> {
    raw(repo, "cr", rev)
}

/// The cr note on `rev`, if one reads and parses; the gate's check 1 reports a bad one.
pub(crate) fn cr_note(repo: &Path, rev: &str) -> Option<CrNote> {
    serde_json::from_str(&cr_raw(repo, rev).ok()??).ok()
}
