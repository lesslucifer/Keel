//! The page scanner: tags, text, links, labels, word caps (split from verify_doc.rs, E-MODSPLIT.W2).

use crate::verify_doc::*;
use std::path::Path;

pub(crate) struct Tag<'a> {
    pub(crate) name: &'a str,
    pub(crate) attrs: &'a str,
    pub(crate) start: usize,
    pub(crate) end: usize,
    pub(crate) closing: bool,
}

/// Tags in document order. A comment or CDATA section is one tag named `!--` and a doctype or
/// processing instruction one named `!`, so `text` drops them whole; a `>` inside a quoted
/// attribute value does not end its tag; a `<` not followed by a letter, `/`, `!` or `?` is text.
pub(crate) fn tags(html: &str) -> Vec<Tag<'_>> {
    let b = html.as_bytes();
    let mut out = vec![];
    let mut i = 0;
    while let Some(p) = html[i..].find('<') {
        let start = i + p;
        i = start + 1;
        let hidden = [("<!--", "-->"), ("<![CDATA[", "]]>")].into_iter().find(|(open, _)| html[start..].starts_with(open));
        if let Some((open, close)) = hidden {
            let from = start + open.len();
            let end = html[from..].find(close).map_or(html.len(), |q| from + q + close.len());
            out.push(Tag { name: "!--", attrs: "", start, end, closing: false });
            i = end;
            continue;
        }
        if !b.get(start + 1).is_some_and(|&c| c.is_ascii_alphabetic() || matches!(c, b'/' | b'!' | b'?')) {
            continue;
        }
        let mut j = start + 1;
        let mut quote = None;
        while j < b.len() {
            match (quote, b[j]) {
                (None, b'>') => break,
                (None, q @ (b'"' | b'\'')) => quote = Some(q),
                (Some(q), c) if c == q => quote = None,
                _ => {}
            }
            j += 1;
        }
        if j == b.len() {
            break;
        }
        let end = j + 1;
        let body = &html[start + 1..j];
        i = end;
        if body.starts_with('!') || body.starts_with('?') {
            out.push(Tag { name: "!", attrs: "", start, end, closing: false });
            continue;
        }
        let (closing, body) = body.strip_prefix('/').map_or((false, body), |r| (true, r));
        let n = body.find(|c: char| c.is_whitespace() || c == '/').unwrap_or(body.len());
        if n > 0 {
            out.push(Tag { name: &body[..n], attrs: &body[n..], start, end, closing });
        }
    }
    out
}

pub(crate) fn attr<'a>(t: &Tag<'a>, key: &str) -> Option<&'a str> {
    let pat = format!(" {key}=\"");
    let s = t.attrs.find(&pat)? + pat.len();
    Some(&t.attrs[s..s + t.attrs[s..].find('"')?])
}

/// (start, end) byte range of the inner html of the element opened by ts[i].
pub(crate) fn span(ts: &[Tag], i: usize) -> Option<(usize, usize)> {
    let mut depth = 0;
    for t in &ts[i..] {
        if t.name != ts[i].name {
            continue;
        }
        depth += if t.closing { -1 } else { 1 };
        if depth == 0 {
            return Some((ts[i].end, t.start));
        }
    }
    None
}

/// Elements that end a run of words where they open or close; every other tag, a comment
/// included, joins the text on its two sides, as a browser shows it (`non-<code>.md</code>`).
pub(crate) const BLOCK: &[&str] = &[
    "address",
    "article",
    "aside",
    "blockquote",
    "body",
    "br",
    "dd",
    "details",
    "div",
    "dl",
    "dt",
    "figcaption",
    "figure",
    "footer",
    "form",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "head",
    "header",
    "hr",
    "html",
    "li",
    "main",
    "nav",
    "ol",
    "p",
    "pre",
    "section",
    "summary",
    "table",
    "tbody",
    "td",
    "tfoot",
    "th",
    "thead",
    "title",
    "tr",
    "ul",
    "!",
];

/// Calls `f` on each run of raw text in html[a..b] with the tag that ends it (`None` for the last).
pub(crate) fn walk<'h>(html: &'h str, ts: &[Tag], a: usize, b: usize, mut f: impl FnMut(&'h str, Option<&Tag>)) {
    let lo = ts.partition_point(|t| t.start < a);
    let hi = ts.partition_point(|t| t.start < b);
    let mut at = a;
    for t in &ts[lo..hi] {
        f(&html[at..t.start.max(at)], Some(t));
        at = t.end.min(b).max(at);
    }
    f(&html[at..b.max(at)], None);
}

/// The text of html[a..b] as a reader sees its words: tags dropped, a block tag one space. With it,
/// the offset in that text where the tag starting at html offset `cut` stands (the text's length
/// when no tag starts there).
pub(crate) fn text(html: &str, ts: &[Tag], a: usize, b: usize, cut: Option<usize>) -> (String, usize) {
    let mut out = String::new();
    let mut at = None;
    walk(html, ts, a, b, |run, t| {
        out.push_str(run);
        if at.is_none() && t.is_some_and(|t| Some(t.start) == cut) {
            at = Some(out.len());
        }
        if t.is_some_and(|t| BLOCK.iter().any(|n| n.eq_ignore_ascii_case(t.name))) {
            out.push(' ');
        }
    });
    let at = at.unwrap_or(out.len());
    (out, at)
}

/// The source of html[a..b] as Mermaid reads it: markup kept, comments and CDATA hidden unless
/// they open inside a `"…"` string, where they are label text.
pub(crate) fn source(html: &str, ts: &[Tag], a: usize, b: usize) -> String {
    let mut out = String::new();
    walk(html, ts, a, b, |run, t| {
        out.push_str(run);
        if let Some(t) = t.filter(|t| t.end <= b && (t.name != "!--" || in_quote(&out))) {
            out.push_str(&html[t.start..t.end]);
        }
    });
    out
}

/// Does `src` end inside a `"…"` string? Quotes count as the scan sees them: decoded, and not on
/// a line the scan skips unread (`%%` lines, `classDef`, `style` and the other directive lines).
pub(crate) fn in_quote(src: &str) -> bool {
    let mut quoted = false;
    for line in decode_with(src, None).split('\n') {
        let w = line.trim_start();
        let word = &w[..w.find(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).unwrap_or(w.len())];
        if !quoted && (w.starts_with("%%") || DIRECTIVES.contains(&word)) {
            continue;
        }
        quoted ^= line.matches('"').count() % 2 == 1;
    }
    quoted
}

pub(crate) fn strip_blocks(html: &str, tag: &str) -> String {
    let (open, close) = (format!("<{tag}"), format!("</{tag}>"));
    let mut s = html.to_string();
    while let Some(a) = s.find(&open) {
        let b = s[a..].find(&close).map_or(s.len(), |b| a + b + close.len());
        s.replace_range(a..b, "");
    }
    s
}

pub(crate) fn scannable(raw: &str) -> String {
    strip_blocks(&strip_blocks(raw, "script"), "style")
}

/// A page's own problems: diagram labels and relative links, and its word cap - by `roles` when a
/// ready data file gives it some, else by `path_cap`. With no data file (`roles` is `None`), a page
/// marked `data-status="draft"` is silent.
pub(crate) fn page_problems(path: &Path, roles: Option<&[String]>, path_cap: Option<(&str, usize)>) -> Vec<String> {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return vec!["cannot read file".into()];
    };
    let html = scannable(&raw);
    let ts = tags(&html);
    let mut errs = vec![];
    if roles.is_none() && root(&ts).is_some_and(|r| attr(r, "data-status") == Some("draft")) {
        return errs;
    }

    let mut scanned = 0;
    for (i, t) in ts.iter().enumerate().filter(|(_, t)| !t.closing && attr(t, "class").is_some_and(|c| c.split_whitespace().any(|c| c == "mermaid"))) {
        if t.start < scanned {
            continue; // inside a block already scanned (an unclosed one runs to the end)
        }
        let (a, b) = span(&ts, i).unwrap_or((t.end, html.len()));
        scanned = b;
        // Scan the decoded source (Mermaid decodes it), report from the source as written.
        let raw = source(&html, &ts, a, b);
        let (src, map) = decode_mapped(&raw);
        for h in hits(&src) {
            let (found, fix) = h.render(|(x, y)| &raw[map[x]..map[y]]);
            errs.push(format!("diagram label not in quotes: {found} - write {fix}"));
        }
    }

    let dir = path.parent().unwrap_or(Path::new("."));
    for t in ts.iter().filter(|t| t.name == "a" && !t.closing) {
        let Some(h) = attr(t, "href") else { continue };
        let file = h.split(['#', '?']).next().unwrap_or("");
        if file.is_empty() || file.contains(':') || file.starts_with('/') {
            continue; // anchors, external schemes, site-absolute: not ours to resolve
        }
        if !dir.join(file).exists() {
            errs.push(format!("dangling relative link: {h}"));
        }
    }

    let roles = roles.filter(|r| !r.is_empty());
    if roles.is_none() && path_cap.is_none() {
        return errs; // no cap applies: no words to count
    }
    let (words, top, marked) = page_words(&html, &ts);
    match (roles, path_cap) {
        (Some(roles), _) => {
            let role = roles.join(" + ");
            if let Some(cap) = role_cap(roles).filter(|c| words > *c) {
                errs.push(format!("page has {words} words, over the {role} cap of {cap}: cut it, or move details to the data file"));
            }
            if roles.iter().any(|r| r == "epic-plan") && top > TOP_CAP {
                errs.push(if marked {
                    format!("epic plan top has {top} words above the heading with id=\"{WORK_ID}\", over the cap of {TOP_CAP}: cut it, or move details below the parts")
                } else {
                    format!("epic plan top has {top} words, over the cap of {TOP_CAP}: no heading has id=\"{WORK_ID}\", so the whole page is the top - mark the parts' heading with it, or cut")
                });
            }
        }
        (None, Some((glob, cap))) if words > cap => {
            errs.push(format!("page has {words} words, over the cap of {cap} that [docs.caps] sets for {glob}: cut it"));
        }
        _ => {}
    }
    errs
}

/// Decodes numeric character references (decimal and hex) and the named entities docs use; any
/// other `&name;` stays as written.
#[cfg(test)]
pub(crate) fn decode(s: &str) -> String {
    decode_with(s, None)
}

/// `decode`, with every unknown `&name;` replaced by `unknown` when one is given.
pub(crate) fn decode_with(s: &str, unknown: Option<char>) -> String {
    decode_core(s, unknown, None)
}

/// `decode`, with `map[j]` the offset in `s` where decoded byte `j` comes from (one entry past the
/// end too), so a decoded range `x..y` is `s[map[x]..map[y]]` as written.
pub(crate) fn decode_mapped(s: &str) -> (String, Vec<usize>) {
    let mut map = Vec::with_capacity(s.len() + 1);
    let out = decode_core(s, None, Some(&mut map));
    (out, map)
}

pub(crate) fn decode_core(s: &str, unknown: Option<char>, mut map: Option<&mut Vec<usize>>) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        let rest = &s[i..];
        let hit = entity_span(rest).and_then(|(name, len)| {
            let named = name.bytes().all(|c| c.is_ascii_alphanumeric());
            entity(name).or(unknown.filter(|_| named)).map(|c| (c, len))
        });
        let (c, len) = hit.unwrap_or_else(|| {
            let c = rest.chars().next().unwrap_or('&');
            (c, c.len_utf8())
        });
        if let Some(m) = map.as_deref_mut() {
            m.extend(std::iter::repeat_n(i, c.len_utf8()));
        }
        out.push(c);
        i += len;
    }
    if let Some(m) = map {
        m.push(s.len());
    }
    out
}

/// At an `&name;` (within 32 bytes), the name and the length of the whole reference.
pub(crate) fn entity_span(rest: &str) -> Option<(&str, usize)> {
    let n = rest.strip_prefix('&')?.bytes().take(32).position(|c| c == b';').filter(|&n| n > 0)?;
    Some((&rest[1..=n], n + 2))
}

pub(crate) fn entity(name: &str) -> Option<char> {
    if let Some(n) = name.strip_prefix('#') {
        // Digits only: a browser leaves a signed reference (`&#+34;`) as text.
        let code = match n.strip_prefix(['x', 'X']) {
            Some(h) if h.bytes().all(|c| c.is_ascii_hexdigit()) => u32::from_str_radix(h, 16).ok()?,
            None if n.bytes().all(|c| c.is_ascii_digit()) => n.parse().ok()?,
            _ => return None,
        };
        return char::from_u32(code);
    }
    Some(match name {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => ' ',
        "mdash" => '—',
        "ndash" => '–',
        "rarr" => '→',
        "larr" => '←',
        "harr" => '↔',
        "hellip" => '…',
        "middot" => '·',
        "bull" => '•',
        "times" => '×',
        "lsquo" => '‘',
        "rsquo" => '’',
        "ldquo" => '“',
        "rdquo" => '”',
        _ => return None,
    })
}

/// Words on a page and in its top, and whether a heading with id `work` ends that top: the text of
/// `<main>` (else `<body>`, else the whole file), the top running from its start to the element with
/// id `work`, or to its end when none has it. A word is a whitespace-separated run, entities decoded,
/// holding a letter or digit: a dash, arrow, `·` or unknown `&name;` is not one; inline tags join
/// the text around them, block tags (`BLOCK`) separate it.
pub(crate) fn page_words(html: &str, ts: &[Tag]) -> (usize, usize, bool) {
    let open = |n: &str| ts.iter().position(|t| t.name == n && !t.closing);
    let (start, end) = match open("main").or_else(|| open("body")) {
        Some(i) => span(ts, i).unwrap_or((ts[i].end, html.len())),
        None => (0, html.len()),
    };
    let work = ts.iter().find(|t| !t.closing && t.start >= start && t.start < end && attr(t, "id") == Some(WORK_ID)).map(|t| t.start);
    // The text is built and decoded once; a word is in the top when it starts before the work heading.
    let (raw, cut) = text(html, ts, start, end, work);
    let mut map = vec![];
    let words = decode_core(&raw, Some('\u{fffd}'), work.is_some().then_some(&mut map));
    let top_end = if work.is_some() { map.partition_point(|&m| m < cut) } else { words.len() };
    let (mut all, mut top) = (0, 0);
    for w in words.split_whitespace().filter(|w| w.chars().any(char::is_alphanumeric)) {
        all += 1;
        top += usize::from(w.as_ptr() as usize - (words.as_ptr() as usize) < top_end);
    }
    (all, top, work.is_some())
}

pub(crate) const FLOWCHARTS: &[&str] = &["flowchart", "graph", "flowchart-elk"];
/// Lines skipped to their end.
pub(crate) const DIRECTIVES: &[&str] = &["classDef", "style", "linkStyle", "direction", "accTitle", "accDescr"];
/// Statements skipped to their end: the line's end or a `;` outside quotes.
pub(crate) const STATEMENTS: &[&str] = &["class", "click", "end"];

/// `hits` read back from `src` itself, as (found, fix).
#[cfg(test)]
pub(crate) fn unquoted_labels(src: &str) -> Vec<(String, String)> {
    hits(src).into_iter().map(|h| h.render(|(x, y)| &src[x..y])).collect()
}

/// A byte range of the scanned source.
pub(crate) type Span = (usize, usize);

/// One unquoted label: the text that names it, and the parts its fix is built from.
pub(crate) struct Hit {
    pub(crate) found: Span,
    pub(crate) pre: Span,
    pub(crate) label: Span,
    pub(crate) post: Span,
    pub(crate) spaced: bool,
}

impl Hit {
    /// (found, fix), each part read through `at` (the source as written).
    pub(crate) fn render<'s>(&self, at: impl Fn(Span) -> &'s str) -> (String, String) {
        let sp = if self.spaced { " " } else { "" };
        (at(self.found).to_string(), format!("{}{sp}\"{}\"{sp}{}", at(self.pre), inner(at(self.label)), at(self.post)))
    }
}

/// Flowchart labels not in double quotes, as spans of `src`.
///
/// The grammar this scanner knows, a subset of Mermaid 11's flowchart: after optional `---` front
/// matter (indented or not), `%%` lines and `%%{…}%%` directives, the header `flowchart`, `graph`
/// or `flowchart-elk` (other diagram kinds are not scanned). The rest is one token stream; a statement starts at a line start or after
/// `;`. A `"…"` string runs across lines and hides every delimiter in it. Labels: a node shape
/// (`A[x]`, `A(x)`, `A{x}`, `A>x]`, doubled and slanted forms) from its opening brackets to the
/// matching close, brackets nesting inside; an edge label between `|…|`; edge text from `--`, `==`
/// or `-.` to the next `--`, `==` or `-.`/`.-` outside quotes, spaced or not. Skipped whole: `%%`
/// lines, `%%{…}%%` directives anywhere and over any lines, `accDescr {…}` blocks (spaced or not),
/// lines opening with `accTitle`, `accDescr:`, `classDef`, `style`, `linkStyle` or `direction`,
/// statements opening with `class`, `click` or `end` (to the `;` or line end), and `N@{…}` shape
/// blocks. `src` is the block's decoded source as Mermaid reads it, markup included (`A[a<br>b]`);
/// a `<` that opens a tag never belongs to an arrow. Each hit is a set of spans the caller reads
/// back from the source as written (entities kept), so a fix hint keeps the label exact, markup
/// and entities included, a `"` written `#quot;`.
///
/// Best effort (owner ruling 2026-11-13): a label this misses is a known limit; refusing a valid
/// diagram, or a hint that changes it, is a bug. Known misses: a bracketless subgraph title, the
/// inside of a quoted label, `N@{…}` shapes, other diagram kinds, a `>…]` shape after an id that
/// ends in a non-ASCII or punctuation character, and a statement after a `;` on a skipped line.
pub(crate) fn hits(src: &str) -> Vec<Hit> {
    let mut rest = src;
    loop {
        let t = rest.trim_start();
        if let Some(d) = t.strip_prefix("%%{") {
            rest = d.find("}%%").map_or("", |p| &d[p + 3..]);
        } else if t.starts_with("%%") {
            rest = t.split_once('\n').map_or("", |(_, r)| r);
        } else if let Some(fm) = t.strip_prefix("---") {
            let fm = fm.split_once('\n').map_or("", |(_, r)| r);
            let mut off = 0;
            rest = "";
            for line in fm.split_inclusive('\n') {
                off += line.len();
                if line.trim() == "---" {
                    rest = &fm[off..];
                    break;
                }
            }
        } else {
            rest = t;
            break;
        }
    }
    let kind = rest.split(|c: char| c.is_whitespace() || c == ';').next().unwrap_or("");
    if !FLOWCHARTS.contains(&kind) {
        return vec![];
    }
    let body = rest.find(['\n', ';']).map_or("", |p| &rest[p + 1..]);
    let off = src.len() - body.len();
    let mut out = vec![];
    scan(body, &mut out);
    let shift = |(x, y): Span| (x + off, y + off);
    for h in &mut out {
        (h.found, h.pre, h.label, h.post) = (shift(h.found), shift(h.pre), shift(h.label), shift(h.post));
    }
    out
}

/// A label's text as it goes inside the quotes of a fix: Mermaid writes a `"` as `#quot;`, and so
/// is every entity that `entity` decodes to one.
pub(crate) fn inner(label: &str) -> String {
    let mut out = String::with_capacity(label.len());
    let mut rest = label;
    while let Some(p) = rest.find(['"', '&']) {
        out.push_str(&rest[..p]);
        rest = &rest[p..];
        let quote = if rest.starts_with('"') { Some(1) } else { entity_span(rest).filter(|&(name, _)| entity(name) == Some('"')).map(|(_, n)| n) };
        rest = match quote {
            Some(n) => {
                out.push_str("#quot;");
                &rest[n..]
            }
            None => {
                out.push('&');
                &rest[1..]
            }
        };
    }
    out.push_str(rest);
    out
}

/// `s[a..b]` without its outer whitespace, as a span.
pub(crate) fn trimmed(s: &str, a: usize, b: usize) -> Span {
    let t = &s[a..b];
    let lead = t.len() - t.trim_start().len();
    (a + lead, (a + lead).max(b - (t.len() - t.trim_end().len())))
}

/// The length of the arrow run at `i`; a `<` that opens a tag (`<b>`) is not part of it.
pub(crate) fn link_run(b: &[u8], i: usize) -> usize {
    let tag = |j: usize| b[j] == b'<' && b.get(j + 1).is_some_and(|c| c.is_ascii_alphabetic() || matches!(c, b'/' | b'!'));
    (i..b.len()).take_while(|&j| is_link(b[j]) && !tag(j)).count()
}

pub(crate) fn is_link(c: u8) -> bool {
    matches!(c, b'-' | b'=' | b'.' | b'<' | b'>')
}

pub(crate) fn is_close(c: u8) -> bool {
    matches!(c, b']' | b')' | b'}')
}

pub(crate) fn is_open(c: u8) -> bool {
    matches!(c, b'[' | b'(' | b'{')
}

pub(crate) fn scan(s: &str, out: &mut Vec<Hit>) {
    let b = s.as_bytes();
    let skip_quoted = |i: usize| b[i + 1..].iter().position(|&c| c == b'"').map_or(b.len(), |q| i + q + 2);
    let line_end = |i: usize| s[i..].find('\n').map_or(s.len(), |p| i + p);
    let stmt_end = |mut j: usize| {
        while j < b.len() && b[j] != b'\n' && b[j] != b';' {
            j = if b[j] == b'"' { skip_quoted(j) } else { j + 1 };
        }
        j.min(b.len())
    };
    let mut i = 0;
    let mut at_start = true;
    while i < b.len() {
        let c = b[i];
        if c == b'%' && s[i..].starts_with("%%{") {
            i = s[i..].find("}%%").map_or(s.len(), |p| i + p + 3);
            continue;
        }
        if c == b'\n' || c == b';' {
            at_start = true;
            i += 1;
            continue;
        }
        if at_start {
            if c.is_ascii_whitespace() {
                i += 1;
                continue;
            }
            at_start = false;
            if s[i..].starts_with("%%") {
                i = line_end(i);
                continue;
            }
            let n = s[i..].find(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).unwrap_or(s.len() - i);
            let word = &s[i..i + n];
            if word == "accDescr" && s[i + n..].trim_start().starts_with('{') {
                i = s[i..].find('}').map_or(s.len(), |p| i + p + 1);
                continue;
            }
            if STATEMENTS.contains(&word) {
                i = stmt_end(i);
                continue;
            }
            if DIRECTIVES.contains(&word) {
                i = line_end(i);
                continue;
            }
            if word == "subgraph" {
                i += n;
                continue;
            }
        }
        if c == b'"' {
            i = skip_quoted(i);
        } else if c == b'@' && b.get(i + 1) == Some(&b'{') {
            let mut j = i + 2;
            while j < b.len() && b[j] != b'}' {
                j = if b[j] == b'"' { skip_quoted(j) } else { j + 1 };
            }
            i = j + 1;
        } else if c == b'|' {
            let mut j = i + 1;
            while j < b.len() && b[j] == b' ' {
                j += 1;
            }
            let from = if j < b.len() && b[j] == b'"' { skip_quoted(j) } else { j };
            let Some(k) = b.get(from..).and_then(|r| r.iter().position(|&c| c == b'|')).map(|k| from + k) else { return };
            let label = trimmed(s, i + 1, k);
            if !s[label.0..].starts_with('"') {
                out.push(Hit { found: (i, k + 1), pre: (i, i + 1), label, post: (k, k + 1), spaced: false });
            }
            i = k + 1;
        } else if is_open(c) || (c == b'>' && i > 0 && (b[i - 1].is_ascii_alphanumeric() || b[i - 1] == b'_')) {
            let mut j = i + 1;
            let mut opens = 1;
            while c != b'>' && j < b.len() && is_open(b[j]) {
                j += 1;
                opens += 1;
            }
            if b[j - 1] == b'[' && j < b.len() && matches!(b[j], b'/' | b'\\') {
                j += 1;
            }
            while j < b.len() && b[j] == b' ' {
                j += 1;
            }
            if j < b.len() && b[j] == b'"' {
                i = skip_quoted(j);
                while i < b.len() && is_close(b[i]) {
                    i += 1;
                }
                continue;
            }
            let mut k = j;
            let mut depth = opens;
            while k < b.len() {
                if b[k] == b'"' {
                    k = skip_quoted(k);
                    continue;
                }
                if is_open(b[k]) {
                    depth += 1;
                } else if is_close(b[k]) {
                    depth -= 1;
                    if depth < opens {
                        break;
                    }
                }
                k += 1;
            }
            let mut close = k;
            while close < b.len() && close - k < opens && is_close(b[close]) {
                close += 1;
            }
            if k > j && matches!(b[k - 1], b'/' | b'\\') {
                k -= 1;
            }
            let pre = (i, i + s[i..j].trim_end().len());
            out.push(Hit { found: (i, close), pre, label: trimmed(s, j, k), post: (k, close), spaced: false });
            i = close;
        } else if is_link(c) {
            let run = link_run(b, i);
            if run == 0 {
                i = s[i..].find('>').map_or(s.len(), |p| i + p + 1); // a tag between statements
                continue;
            }
            let from = i + s[i..i + run].len() - s[i..i + run].trim_start_matches('<').len();
            let arrow = &s[from..i + run];
            let ends_arrow = |n: &u8| matches!(n, b'x' | b'o') && arrow != "-.";
            let opens_text = matches!(arrow, "--" | "==" | "-.") && b.get(i + run).is_some_and(|n| !ends_arrow(n));
            i += run;
            if opens_text {
                let shut: &[u8] = if arrow == "-." { b".-" } else { arrow.as_bytes() };
                let mut k = i;
                while k < b.len() && !b[k..].starts_with(shut) {
                    k = if b[k] == b'"' { skip_quoted(k) } else { k + 1 };
                }
                if k >= b.len() {
                    return;
                }
                if arrow == "-." {
                    while k > i && b[k - 1] == b'.' {
                        k -= 1;
                    }
                    if k > i && b[k - 1] == b'-' {
                        k -= 1;
                    }
                }
                let label = trimmed(s, i, k);
                let end = link_run(b, k);
                if !s[label.0..].starts_with('"') {
                    out.push(Hit { found: (from, k + end), pre: (from, i), label, post: (k, k + end), spaced: true });
                }
                i = k + end;
            }
        } else {
            i += 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// E-APPLIST.W12 (`keel doc-roles`): data_head gives data_roles' roles - the same Ok or Err on
    /// every case of the shared table - and the id and page of the document holding artifact.
    #[test]
    fn data_head_gives_the_roles_data_roles_gives_and_the_holding_documents_id_and_page() {
        let table: serde_json::Value = serde_json::from_str(include_str!("../tests/data/data-roles.json")).expect("the case table is JSON");
        for case in table["cases"].as_array().expect("cases") {
            let src = case["src"].as_str().expect("src");
            assert_eq!(data_head(src).map(|h| h.roles), data_roles(src), "{src:?}");
        }
        let head = |src: &str| data_head(src).unwrap();
        assert_eq!(
            head("artifact: wu-plan\nid: E-A.W1\npage: a-plan.html\n"),
            DataHead { roles: vec!["wu-plan".into()], id: Some("E-A.W1".into()), page: Some("a-plan.html".into()) }
        );
        let other = head("id: E-B.W9\npage: b.html\n---\nartifact: [epic-result, wu-result]\nid: \" E-A \"\npage: 'a.html'\n");
        assert_eq!((other.id.as_deref(), other.page.as_deref()), (Some("E-A"), Some("a.html")), "the holding document's, trimmed");
        let none = head("artifact: wu-plan\nid: [E-A]\npage: \"  \"\n");
        assert_eq!((none.id, none.page), (None, None), "a list or blank text is no id or page");
        assert_eq!(head("{artifact: wu-result, id: E-A.W2, page: r.html}\n").page.as_deref(), Some("r.html"));
        assert!(data_head("status: ready\n").is_err_and(|e| e == "no field \"artifact\""));
    }

    /// Epic code review round 2, blocker 2: a decoded range maps back to the source as written.
    #[test]
    fn a_decoded_range_maps_back_to_the_source() {
        let raw = "A[Vec&lt;String&gt;] é&amp;lt;";
        let (d, map) = decode_mapped(raw);
        assert_eq!(d, "A[Vec<String>] é&lt;");
        assert_eq!(map.len(), d.len() + 1);
        assert_eq!(&raw[map[1]..map[14]], "[Vec&lt;String&gt;]");
        assert_eq!(&raw[map[15]..map[d.len()]], "é&amp;lt;");
        let raw = "flowchart LR\n  A[a&nbsp;b]";
        let (d, map) = decode_mapped(raw);
        let h = hits(&d);
        assert_eq!(h[0].render(|(x, y)| &raw[map[x]..map[y]]), ("[a&nbsp;b]".into(), "[\"a&nbsp;b\"]".into()));
        assert_eq!(super::inner("a&quot;b\"c"), "a#quot;b#quot;c");
    }

    /// Epic code review round 3, nit: every form entity() decodes to `"` is written `#quot;`.
    #[test]
    fn every_quote_entity_is_written_as_quot() {
        assert_eq!(super::inner(r#"a"b&quot;c&#34;d&#034;e&#x22;f&#X22;g&#x0022;h&amp;i"#), "a#quot;b#quot;c#quot;d#quot;e#quot;f#quot;g#quot;h&amp;i");
    }

    /// Epic code review round 4, I2: a character reference with a sign is no entity.
    #[test]
    fn a_signed_character_reference_is_no_entity() {
        assert_eq!(super::entity("#34"), Some('"'));
        assert_eq!(super::entity("#x22"), Some('"'));
        for signed in ["#+34", "#-34", "#x+22", "#X+22", "#x", "#"] {
            assert_eq!(super::entity(signed), None, "{signed}");
        }
        assert_eq!(decode("&#+34;"), "&#+34;");
        assert_eq!(super::inner("a&#+34;b"), "a&#+34;b");
    }

    /// Epic code review round 2, blocker 3: a comment is hidden only outside a quoted string.
    #[test]
    fn a_comment_inside_a_quoted_string_is_kept() {
        let html = r#"A["<!--"] --> B["b"] <!-- [z] --> C"#;
        let ts = tags(html);
        assert_eq!(super::source(html, &ts, 0, html.len()), r#"A["<!--"] --> B["b"]  C"#);
        let html = r#"A[&#34;<!--&#34;] --> B <!-- [z] --> C"#;
        let ts = tags(html);
        assert_eq!(super::source(html, &ts, 0, html.len()), r#"A[&#34;<!--&#34;] --> B  C"#, "an entity quote counts");
        assert!(super::in_quote("A[\"a\n  b") && super::in_quote("A[&quot;a"));
        assert!(!super::in_quote("%% 5&quot; screen\n  style A x:\"\n  classDef c y:&#34;\n  A[\"a\"] --> "), "skipped lines do not count");
    }

    /// Epic code review round 1, nit: a label is reported as written in the source, spaces kept.
    #[test]
    fn a_label_is_reported_as_written() {
        assert_eq!(unquoted_labels("flowchart LR\n  A -->| yes | B"), vec![("| yes |".into(), "|\"yes\"|".into())]);
        assert_eq!(unquoted_labels("flowchart LR\n  A[ yes ] --> B"), vec![("[ yes ]".into(), "[\"yes\"]".into())]);
    }

    /// Code review round 2, B5: the hint keeps the label's text exact.
    #[test]
    fn the_hint_keeps_the_label_text_exact() {
        assert_eq!(unquoted_labels("flowchart LR\n  A[\"a\"] -. yes -.-> B[\"b\"]"), vec![("-. yes -.->".into(), "-. \"yes\" -.->".into())]);
        assert_eq!(unquoted_labels("flowchart LR\n  A[say \"hi\" now]"), vec![("[say \"hi\" now]".into(), "[\"say #quot;hi#quot; now\"]".into())]);
    }

    #[test]
    fn a_page_counts_its_main_and_marks_whether_a_work_heading_ends_its_top() {
        let html = "<html><head><title>t t</title></head><body><header>a b c</header><main><p>one two</p><h2 id=\"work\">three</h2><p>four</p></main><footer>x</footer></body></html>";
        let ts = tags(html);
        assert_eq!(page_words(html, &ts), (4, 2, true));
        let html = "<body><p>one two</p><h2 id=\"other\">three</h2></body>";
        let ts = tags(html);
        assert_eq!(page_words(html, &ts), (3, 3, false));
        let html = "<main><p data-htmldoc-id=\"work\">one</p><p>two</p></main>";
        let ts = tags(html);
        assert_eq!(page_words(html, &ts), (2, 2, false), "only an id attribute marks the work");
        let html = "<main><p>a &amp; b &mdash; c&#32;d &zz;</p><h2 id=\"work\">e&nbsp;f</h2><p>g</p></main>";
        let ts = tags(html);
        assert_eq!(page_words(html, &ts), (7, 4, true), "decoded once, the top split where the heading stands");
    }
}
