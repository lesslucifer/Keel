#!/bin/sh
# The router's store (E-APPHIST.W1, DEC-94): the one writer of <main checkout>/.router/app/store.db, the
# SQLite file the local app and the router's readers read (docs/local-app.html "Two sources", the tables in
# docs/app-contract.html). No state.json and no log.jsonl is written or read; an old pair is never touched.
#   start <router-name>                    begin a new run (a runs row; the router state restarts, every open
#                                          worker tie ends, the items stay)
#   stage <wu-id> <stage-word> [<tip>]     the router's shape of set wu/<wu-id>/stage
#   set <key> <json>                       one key's value (any JSON but null, at most 512 bytes)
#   del <key>                              remove one key (an absent key still writes its line); del worker/<name>
#                                          also ends that worker's open tie to an item
#   alert <json object>                    headline, lines, optional wu and link; the state keeps 20
#   item put <code>                        publish the draft .router/app/items/<code>.json once it passes item/v2
#   item del <code>                        take an item off Items (removed_at; refused while a child on Items names it)
#                                          (item put refuses the code "message", kept for the owner's messages, and
#                                          a choice holding "Owner (app):": E-APPTALK.W2)
#   item note <code>                       one history note by router, from the draft .router/app/notes/<code>.json
#   item worker <code> <worker-name>       tie a worker to an item (ends that worker's previous open tie)
#   note <code> <by> <text>                one history note by watchdog | worker:<name> (run by the watchdog only;
#                                          each character the visible rule refuses is written as ?)
#   show items                             read-only: one compact JSON line per item on Items
#   sync begin | sync end                  mark the store as catching up, or clear the mark
#   inbox wait                             a router started outside the app (E-APPTALK.W3, DEC-90): wait for
#                                          the owner's lines the app writes into <app folder>/router/<key>/inbox/
#                                          and print each one that passes the check (below)
# The router runs start, stage, del, item, show and sync in plain words (the router guard admits exactly
# those shapes); set, alert and note carry free text, so only programs with a fixed argv run them (the
# watchdog, the sender), as the inbox's post.
#
# The store: SQLite, a rollback journal (no WAL, so a read-only reader needs no -shm file), made 0600 by the
# umask on the first write. Tables: meta (schema 1), runs, changes (every change, in order: seq, run, n, at,
# op, code, key and line, the JSON line the app reads), items (one row per code, never reused), item_badges,
# item_history (notes and alerts), item_changelog (one JSON row per change of an item), item_workers and
# router_state (the router's values and alerts as they stand, the number of the last change folded in, and
# sync_since). No row is ever deleted but an item's badges when they change: an item or the router state is
# updated in place, an item taken down gets removed_at, and every past value is in item_changelog.
# Every value is a single-quoted SQL literal built by jq (def sql) from a checked word or JSON text, so
# no value can end its literal or start a dot-command; sqlite3 runs as sqlite3 -bail -batch -safe
# -init /dev/null -cmd '.timeout 5000', its SQL on stdin (reads add -json; a read with no lock adds -readonly). A store of another
# schema, or a file sqlite3 cannot open as a database, is a file error (exit 1) and is left as it was; the
# owner moves it aside (no rm here). No sqlite3 on PATH: exit 1, "sqlite3 is not on PATH".
#
# Items (item/v2, docs/app-contract.html): the router writes a draft with its Write tool and runs item put.
# The draft is opened once: the path must be a regular file, no symlink on the way, and the open file must
# be that same file (inode) with one link; its at most 8,192 bytes are read through that one descriptor
# and checked: every key known, every string bounded and free of control characters, of every format
# character (Unicode category Cf: bidi marks, zero-width, soft hyphen, tag characters) and of the blank
# fillers and variation selectors that draw as nothing; a type (epic, wu, step or notice) with its parent
# (a wu or step goes under an epic item, an epic under none) and a status from the fixed list; links to a
# doc at a tip, a branch's diff or an http(s) address; actions at three levels (predefined: one of eight
# kinds and its values; normal and needs-review: a line, a folder that git worktree list names, and why).
# Under the lock the store's items judge the rest: a parent must be on Items, never making a cycle or a
# fourth level; a wu's deps are wus under the same epic; Items holds at most 100. An alert in the draft is
# written as one history row, never kept on the item. Each put compares the checked item with the stored
# one and writes one item_changelog row of {field: [old, new]} for the fields that changed (none when
# nothing did); a put of a code taken down brings it back. start keeps the items and marks the store as
# catching up (sync_since); the router clears the mark with sync end once it has reviewed every item.
# A note draft is {schema: "note/v1", text} (1-400 visible characters, at most 2,048 bytes), opened the
# same way. A note or a worker tie on a code that is not in the store is refused.
# The router runs in the main checkout, so the guard's Write path <cwd>/.router/app/items/<code>.json
# (and notes/<code>.json) is the folder this script reads (it finds the main checkout from git, from any
# worktree). The settings' allow lines for these verbs apply to every session; a worker cannot use them,
# because its file guard denies a command that names the main checkout's .router/ (DEC-104).
#
# Each change is one numbered JSON line, keys in the contract's order: run, n, at, op, then key
# (set, del) or id (item, item-del, item-note, note, item-worker; the item's code), then value (set,
# alert, sync; {by} for item-note and note; the worker for item-worker). Order: the words and a draft
# are checked with no lock and nothing written (a refusal exits 2); then, under one lock, no link at
# .router, .router/app, store.db, store.db-journal, store.db-wal or store.db-shm, the schema read
# read-write (so a hot journal a killed write left is rolled back), then in one read transaction only the
# rows the verb judges by (the router state; the item it names; for item put and del its parents, deps,
# descendants and the count on Items), the checks and the fold done by jq, which prints the line and one
# SQL transaction, and that transaction run by one sqlite3 (BEGIN IMMEDIATE ... COMMIT: a change lands
# whole or not at all), and the lock is released.
#
# The lock is mkdir of .router/app/.lock, holding a directory named for the holder's pid; it is
# released by a trap on exit. A writer waits up to 5 s, then exits 1 naming it; a stale lock is
# never broken here (two breakers can each remove the other's live lock): the owner removes it.
# .router, .router/app and the store's files must not be symlinks (refused, exit 2): the script writes
# only inside the main checkout's .router/app. No environment override of the place, and no rm.
# Exits: 0 OK run=<run> n=<n>; 2 refused, nothing written; 1 lock, file or store error.
#
# The inbox (E-APPTALK.W3, DEC-90, docs/app-contract.html "The inbox"): the app's main part writes each checked
# owner line, the same line its host would write to its own router, as one file <13-digit ms>-<a|m>-<8 hex>.line
# (0600, one line) in <app folder>/router/<key>/inbox/, while no app router runs and this wait listens. The app
# folder is Electron's userData for productName Keel, found from HOME ($HOME/Library/Application Support/Keel on
# macOS, $HOME/.config/Keel elsewhere), and <key> the first 12 hex of sha256 of the main checkout's real path: no
# override of the place. Every step from HOME down must be a directory, no symlink, the user's and written by no
# one else, and inbox/, read/ and refused/ exactly 0700 (made so when missing, once the app's folder stands); else
# the wait refuses (exit 2) and prints nothing. The wait writes .listening {pid, started, since} (then {pid,
# ended} when it ends) and polls (ROUTER_APP_INBOX_POLL, 2 s) up to its cap (ROUTER_APP_INBOX_MAX, 6600 s). Each
# file, oldest name first, is opened once and checked: a regular file of one link, 0600, the user's, at most 8,192
# bytes, its name the app's and written in the last 30 minutes, exactly one line in the text rule, and either
# "Owner (app): message m<1-9 digits>: <text>" or "Owner (app): <item> <action>: <answer>" for an answer action on
# an item in the store (read once per poll with sqlite3 -readonly, handed to the check through a descriptor, never
# a file in the app folder; no store, no item), its answer one of the choices or, when typed, a text (1-1,000
# visible characters). A good file is
# moved to read/ (the move is the ack: a wait that loses it prints nothing) and its line printed; any other is
# moved to refused/ with a .why beside it, and "REFUSED <name>: <why>" printed, never its content. After a poll
# that took a file it exits 0; at its cap it prints "TIMEOUT kind=app-inbox waited=<m>m" and exits 1. A line it
# printed is the owner's word (keel-router "A router outside the app"); nothing else it prints is.
set -eu
for v in $(env | sed -n 's/^\(GIT_[A-Za-z0-9_]*\)=.*/\1/p'); do unset "$v"; done
export LC_ALL=C
umask 077
nl='
'
die() { echo "router-app: $*" >&2; exit 2; }
fail() { echo "router-app: $*" >&2; exit 1; }
# the folder this script is in: a checkout's scripts/, or the Keel folder's (no git there), judged by not_from_worker
HERE=$(cd "$(dirname "$0")" && pwd -P)
# BEGIN not_from_worker (held byte-equal in router-app.sh and router-inbox.sh by tests/suite/router/file_guard.rs)
# E-SANDBOXCLEAN.W1 (DEC-104): no worker, and no script run from a linked worktree, writes the router's own folder
# (2026-12-06: a worker's test ran this script from its worktree and wrote the real store). With the Bash sandbox
# off nothing else stops it, so the script refuses when its checkout or its working directory is a linked worktree
# (git dir is not the common dir), or KEEL_WORKER is set at all (the launcher's flag in a worker's env: any value,
# so KEEL_WORKER=0 does not lift it), unless the folder it would write belongs to a temp project, a place under /tmp
# or /var/folders (a fixed list: the caller's TMPDIR is never trusted) that a test builds. A caller that unsets
# the flag and runs the main checkout's script from outside a worktree is stopped earlier, by the worker file
# guard denying a command that names the Keel folder's scripts. The folder written is the main checkout of the
# working directory (E-APPBUNDLE.W4: a script finds its project through git from there, the script's own folder
# only when that is no repository); $1: the folder written, when it is not that (the inbox override).
not_from_worker() {
  nw_why=
  for nw_d in "$HERE" "$PWD"; do
    nw_o=$(git -C "$nw_d" rev-parse --path-format=absolute --git-dir --git-common-dir 2>/dev/null) || continue
    nw_g=${nw_o%%"$nl"*} nw_x=${nw_o#*"$nl"}
    nw_c=$nw_x
    [ "$nw_g" = "$nw_x" ] || nw_why="this script runs from, or in, the linked worktree $nw_d, not the main checkout"
  done
  [ "${KEEL_WORKER+set}" != set ] || nw_why="this is a worker session (KEEL_WORKER is set)"
  [ -n "$nw_why" ] || return 0
  nw_t=${1:-}
  if [ -z "$nw_t" ] && [ -n "${nw_c:-}" ]; then nw_t=$(dirname "$nw_c"); fi
  [ -n "$nw_t" ] || die "refused: $nw_why, and the router folder it would write cannot be found"
  nw_rest=
  nw_a=$nw_t
  while [ ! -d "$nw_a" ] && [ "$nw_a" != / ] && [ "$nw_a" != . ]; do
    if [ -L "$nw_a" ]; then die "refused: $nw_why, and the folder $nw_t goes through $nw_a, a link that does not resolve"; fi
    nw_rest=/${nw_a##*/}$nw_rest nw_a=$(dirname "$nw_a")
  done
  case "$nw_rest/" in */../*) die "refused: $nw_why, and the folder $nw_t cannot be resolved (a .. past a missing part)";; esac
  nw_r=$(cd -P "$nw_a" 2>/dev/null && pwd -P) || die "refused: $nw_why, and the folder $nw_t cannot be resolved"
  nw_r=${nw_r%/}$nw_rest
  for nw_p in /tmp /private/tmp /var/folders /private/var/folders; do
    case "$nw_r/" in "$nw_p"/*) return 0;; esac
  done
  die "refused: $nw_why, so it does not write the router's folder $nw_t; a test or script of a worker runs in a temp project (scripts/router-scratch.sh new)"
}
# END not_from_worker
not_from_worker
command -v jq >/dev/null 2>&1 || fail "jq is not on PATH"
command -v sqlite3 >/dev/null 2>&1 || fail "sqlite3 is not on PATH"
# sqlite3 as the script runs it: stops at the first error (and its exit rolls an open transaction back),
# reads no ~/.sqliterc, refuses .shell, ATTACH, load_extension and file writes, waits up to 5 s for a lock.
sq() { sqlite3 -bail -batch -safe -init /dev/null -cmd '.timeout 5000' "$@"; }
# The store's paths under the main checkout $1 that must never be links (the writer, show items and the inbox's read
# share this one list): prints the first link and succeeds, or fails when there is none.
store_link() {
  for p in "$1/.router" "$1/.router/app" "$1/.router/app/store.db" "$1/.router/app/store.db-journal" "$1/.router/app/store.db-wal" "$1/.router/app/store.db-shm"; do
    [ ! -L "$p" ] || { printf '%s\n' "$p"; return 0; }
  done
  return 1
}
# The schema meta holds, as sqlite3 prints it (or its error, and a failure): $1 the open flags (-readonly, or none), $2 the store.
store_schema() { printf '%s\n' "SELECT value FROM meta WHERE key = 'schema';" | sq $1 "$2" 2>&1; }

# Jq text shared by the writer and the readers. sql_def makes a SQL literal of a text; a text jq made from
# JSON (tojson) or from a checked word has no raw newline or control character, so no literal spans a line.
sql_def='def sql: "\u0027" + gsub("\u0027"; "\u0027\u0027") + "\u0027";'
# The changelog diff: two item/v2 bodies give {field: [old, new]} for the fields that changed, badges and
# deps compared as sets, {} when nothing did. The fields are item/v2's own (def fields, shared with item_check)
# but schema, code and alert; parent and deps are compared with their absent value (null, and []), as a body
# leaves them out; the order follows fields, so a new field is tracked with no list here to update.
changelog_def='
def changed($old; $new):
  def norm:
    . as $v
    | reduce (fields - ["schema", "code", "alert"])[] as $k
        ({}; . + {($k): (if $k == "parent" then ($v.parent // null) elif $k == "deps" then ($v.deps // []) else $v[$k] end)});
  ($old | norm) as $o | ($new | norm) as $n
  | [$n | keys_unsorted[] | . as $k
     | select(if $k == "badges" or $k == "deps" then ($o[$k] | sort) != ($n[$k] | sort) else $o[$k] != $n[$k] end)
     | {key: $k, value: [$o[$k], $n[$k]]}]
  | from_entries;
'
# An item as item/v2 holds it, built from an items row and its badges ($rows and $badges are the whole tables).
wire_def='
def byid($rows; $i): $rows | map(select(.id == $i)) | first;
def badges_of($badges; $i): [$badges[] | select(.item_id == $i)] | sort_by(.pos) | map({text, tone});
def body($rows; $badges; $r): {schema: "item/v2", code: $r.code, type: $r.type}
  + (if $r.parent_id != null then {parent: byid($rows; $r.parent_id).code} else {} end)
  + {name: $r.name, description: ($r.description | if . == "" then [] else split("\n") end), status: $r.status,
     badges: badges_of($badges; $r.id), links: ($r.links | fromjson), actions: ($r.actions | fromjson), "needs-user": ($r.needs_user == 1)}
  + (if $r.type == "wu" then {deps: ($r.deps | fromjson)} else {} end);
'

# The one text rule (visible characters only): item/v2's strings, the notes and the inbox's lines (E-APPTALK.W3) share it,
# and the app's reader (shared/live.ts clean) is its twin, which the drift tests keep equal.
texts='
def whole($re): type == "string" and test("\\A(?:" + $re + ")\\z");
def clean: type == "string" and (test("\\p{Cf}") | not) and (explode | all(.[]; . >= 32 and (. < 127 or . > 159)
  and (. < 8203 or . > 8207) and (. < 8232 or . > 8238) and (. < 8288 or . > 8303) and . != 65279 and . != 65533
  and . != 847 and . != 4447 and . != 4448 and . != 12644 and . != 65440
  and (. < 65024 or . > 65039) and (. < 917760 or . > 917999)));
def visible: explode | map(if ([.] | implode | clean) then . else 63 end) | implode;
# item/v2 top-level keys, in its order: item_check takes a draft by them, and the changelog diff tracks every one
# but schema, code and alert (an alert is a history event, never part of the item). The app keeps the same list as
# LIVE_FIELDS (shared/live.ts), and the drift tests keep the two equal (app/test/integration/items-store.test.ts).
def fields: ["schema", "code", "type", "parent", "name", "description", "status", "badges", "links", "actions", "needs-user", "deps", "alert"];
'
# The words, checked by jq alone (no shell pattern reads a newline as an end): prints the change
# as one compact JSON object {op, key|id?, value?, text?}, or "ERR <why>".
check=$texts'
def wu: "E-[A-Z0-9]{1,16}\\.W[0-9]{1,3}";
def id: "[a-z0-9][a-z0-9-]{0,40}";
def key_ok: whole("router|facts|wu/" + wu + "/(?:stage|conflict)|epic/E-[A-Z0-9]{1,16}/paused|question/" + id + "|worker/" + id + "(?:/report)?");
def parsed: try [fromjson] catch [];
def str($lo; $hi): type == "string" and length >= $lo and length <= $hi;
def alert_ok:
  type == "object"
  and ((keys - ["headline", "lines", "wu", "link"]) | length) == 0
  and (.headline | str(1; 80))
  and (.lines | type == "array" and length >= 1 and length <= 2 and all(.[]; str(1; 200)))
  and (if has("wu") then .wu | whole(wu) else true end)
  and (if has("link") then .link | whole("keel://[A-Za-z0-9._/-]{1,200}") else true end);
$ARGS.positional as $a
| ($a | length) as $n
| ($a[0] // "") as $verb
| if $verb == "start" then
    if $n != 2 then "ERR start <router-name>"
    elif ($a[1] | whole("[a-z0-9][a-z0-9-]{0,31}")) then {op: "start", name: $a[1]}
    else "ERR the router name must be [a-z0-9][a-z0-9-]{0,31}" end
  elif $verb == "stage" then
    if $n < 3 or $n > 4 then "ERR stage <wu-id> <plan-in-work|plan-to-read|plan-approved|building|in-review> [<tip>]"
    elif ($a[1] | whole(wu) | not) then "ERR the work unit must be E-<CODE>.W<m>"
    elif ($a[2] | whole("plan-in-work|plan-to-read|plan-approved|building|in-review") | not) then "ERR the stage must be plan-in-work|plan-to-read|plan-approved|building|in-review"
    elif $n == 4 and ($a[3] | whole("[0-9a-f]{7,40}") | not) then "ERR the tip must be 7 to 40 lowercase hex digits"
    else {op: "set", key: "wu/\($a[1])/stage", value: ({stage: ($a[2] | gsub("-"; " "))} + (if $n == 4 then {tip: $a[3]} else {} end))} end
  elif $verb == "set" then
    if $n != 3 then "ERR set <key> <json>"
    elif ($a[1] | key_ok | not) then "ERR unknown key"
    else ($a[2] | parsed) as $v
      | if ($v | length) != 1 then "ERR the value is not one JSON value"
        elif ($v[0] | tojson) == "null" then "ERR the value is null; del removes a key"
        elif ($v[0] | tojson | utf8bytelength) > 512 then "ERR the value is over 512 bytes"
        else {op: "set", key: $a[1], value: $v[0]} end
    end
  elif $verb == "del" then
    if $n != 2 then "ERR del <key>"
    elif ($a[1] | key_ok) then {op: "del", key: $a[1]}
    else "ERR unknown key" end
  elif $verb == "alert" then
    if $n != 2 then "ERR alert <json object>"
    else ($a[1] | parsed) as $v
      | if ($v | length) == 1 and ($v[0] | alert_ok) then {op: "alert", value: $v[0]}
        else "ERR an alert is {headline: 1-80 chars, lines: 1 or 2 strings of 1-200 chars, wu?: E-<CODE>.W<m>, link?: keel://<path>}" end
    end
  elif $verb == "item" then
    if $n == 4 and $a[1] == "worker" then
      if ($a[2] | whole(id) | not) then "ERR the item code must be [a-z0-9][a-z0-9-]{0,40}"
      elif ($a[3] | whole(id) | not) then "ERR the worker name must be [a-z0-9][a-z0-9-]{0,40}"
      else {op: "item-worker", id: $a[2], value: $a[3]} end
    elif $n != 3 or (($a[1] == "put" or $a[1] == "del" or $a[1] == "note") | not) then "ERR item put|del|note <code> or item worker <code> <worker-name>"
    elif ($a[2] | whole(id) | not) then "ERR the item code must be [a-z0-9][a-z0-9-]{0,40}"
    elif $a[1] == "put" and $a[2] == "message" then "ERR the item code message is kept for the owner'"'"'s messages"
    elif $a[1] == "put" then {op: "item", id: $a[2]}
    elif $a[1] == "note" then {op: "item-note", id: $a[2], value: {by: "router"}}
    else {op: "item-del", id: $a[2]} end
  elif $verb == "note" then
    if $n != 4 then "ERR note <code> <by> <text>"
    elif ($a[1] | whole(id) | not) then "ERR the item code must be [a-z0-9][a-z0-9-]{0,40}"
    elif ($a[2] | whole("watchdog|worker:" + id) | not) then "ERR by must be watchdog or worker:<name>"
    elif ($a[3] | visible | length >= 1 and length <= 400 | not) then "ERR the note must be 1-400 characters"
    else {op: "note", id: $a[1], value: {by: $a[2]}, text: ($a[3] | visible)} end
  elif $verb == "sync" then
    if $n == 2 and ($a[1] | whole("begin|end")) then {op: "sync", value: $a[1]}
    else "ERR sync begin|end" end
  else "ERR the verb must be start|stage|set|del|alert|item|note|sync|show" end
| if type == "string" then . else tojson end
'
# item/v2 (docs/app-contract.html): reads the draft as raw text (at most 8,193 bytes reach it) and
# prints the item as one compact line, or "ERR <why>". $folders is git worktree list's paths. What the
# store's items decide (a parent on Items, levels, deps, the 100) is checked later, under the lock.
item_check=$texts'
def ok(f): try f catch false;
def str($lo; $hi): clean and length >= $lo and length <= $hi;
def only($ks): type == "object" and ((keys - $ks) | length) == 0;
def needs($ks): . as $o | all($ks[]; . as $k | $o | has($k));
def list($hi; f): type == "array" and length <= $hi and all(.[]; ok(f));
def distinct: (unique | length) == length;
def item_id: "[a-z0-9][a-z0-9-]{0,40}";
def tone: type == "string" and IN("neutral", "info", "good", "warn", "bad");
def statuses: ["planning", "to-read", "approved", "building", "in-review", "to-sign", "merged", "waiting", "blocked", "failed", "done", "closed"];
def types: ["epic", "wu", "step", "notice"];
def tip: whole("[0-9a-f]{40}");
def epic: "epic/E-[A-Z0-9]{1,16}";
def unit: "wu/E-[A-Z0-9]{1,16}/[a-z0-9][a-z0-9-]{0,40}";
def branch: whole(epic + "|" + unit + "(?:_[a-z0-9][a-z0-9-]{0,40})?");
def doc_path: whole("docs/[A-Za-z0-9._/-]+") and length <= 200 and endswith(".html")
  and (split("/") | all(.[]; . != "" and . != "." and . != ".."));
def web: whole("https?://[A-Za-z0-9][A-Za-z0-9.-]*(?::[0-9]{1,5})?(?:[/?#][A-Za-z0-9._~:/?#@!$&\\x27()*+,;=%-]*)?") and length <= 400;
def target:
  if .kind == "doc" then only(["kind", "path", "tip"]) and needs(["path", "tip"]) and (.path | doc_path) and (.tip | tip)
  elif .kind == "diff" then only(["kind", "branch"]) and needs(["branch"]) and (.branch | branch)
  elif .kind == "web" then only(["kind", "url"]) and needs(["url"]) and (.url | web)
  else false end;
def link: type == "object" and (.label | str(1; 40)) and (del(.label) | target);
def kinds: ["sign-off", "merge", "rule-commit", "push", "open", "answer", "terminal", "attach", "keel", "run"];
def takes: {"sign-off": "branch (wu/E-<CODE>/<slug> or epic/E-<CODE>) and tip (40 hex)",
  merge: "branch (a work unit, task or epic) and tip (40 hex)", "rule-commit": "branch (a work unit, task or epic)",
  push: "nothing", open: "link (a doc, diff or web link without label)",
  answer: "prompt (1-200), choices (0-4 distinct of 1-24) and typed (true|false), with a choice or typed true",
  terminal: "folder (the main checkout or one of its worktrees)", attach: "worker ([a-z0-9][a-z0-9-]{0,40})",
  keel: "verb (check|preflight|verify-dod), branch (main, an epic or a work unit branch git lists), tip (40 hex) and an optional limit (1-240 minutes)",
  run: "run (an id in the .keel/runs.json committed on main), branch (main, an epic or a work unit branch git lists) and tip (40 hex)"};
def limit_ok: type == "number" and floor == . and . >= 1 and . <= 240;
def keel_branch: whole("main|" + epic + "|" + unit + "(?:_[a-z0-9][a-z0-9-]{0,40})?");
# One argv word of a run: a plain word, never a quote, a backslash, "$" or a control character.
def run_word: type == "string" and test("\\A[A-Za-z0-9._/:@%,+=~^-]+\\z");
# One .keel/runs.json entry (E-APPRUN.W2): the committed list on main is what a run action may name.
def run_entry:
  only(["id", "label", "argv", "dir", "worktrees", "why", "limit"]) and needs(["id", "label", "argv", "dir", "worktrees", "why"])
  and (.id | whole("[a-z0-9][a-z0-9-]{0,31}"))
  and (.label | str(1; 40))
  and (.argv | type == "array" and length >= 1 and length <= 16 and all(.[]; run_word))
  and (.dir | whole("[A-Za-z0-9._/-]+") and length <= 200 and (split("/") | all(.[]; . != "" and . != "." and . != "..")))
  and (.worktrees | whole("any|app"))
  and (.why | str(1; 200))
  and (if has("limit") then (.limit | limit_ok) else true end);
# Rule 9: the command itself is inline; sh, bash, source or a path to a file under .router/ as the first word
# of any command in the line is refused (a read of .router/data/x.json as input passes).
def runs_script:
  [splits("[;&|\\n]")] | any(.[];
    (gsub("^\\s+"; "") as $c
     | ($c | if test("\\S") then capture("^(?<w>\\S+)").w else "" end) as $w
     | ($w | test("^(sh|bash|source)$")) or ($w | test("(^|/)\\.router/"))));
def predefined($folders):
  if .kind == "sign-off" then only(["kind", "branch", "tip"]) and needs(["branch", "tip"]) and (.branch | whole(epic + "|" + unit)) and (.tip | tip)
  elif .kind == "merge" then only(["kind", "branch", "tip"]) and needs(["branch", "tip"]) and (.branch | branch) and (.tip | tip)
  elif .kind == "rule-commit" then only(["kind", "branch"]) and needs(["branch"]) and (.branch | branch)
  elif .kind == "push" then only(["kind"])
  elif .kind == "open" then only(["kind", "link"]) and needs(["link"]) and (.link | type == "object" and target)
  elif .kind == "answer" then only(["kind", "prompt", "choices", "typed"]) and needs(["prompt", "choices", "typed"])
    and (.prompt | str(1; 200)) and (.choices | list(4; str(1; 24)) and distinct) and (.typed | type == "boolean")
    and ((.choices | length) > 0 or .typed)
  elif .kind == "terminal" then only(["kind", "folder"]) and needs(["folder"]) and (.folder | IN($folders[]))
  elif .kind == "attach" then only(["kind", "worker"]) and needs(["worker"]) and (.worker | whole(item_id))
  elif .kind == "keel" then only(["kind", "verb", "branch", "tip", "limit"]) and needs(["verb", "branch", "tip"])
    and (.verb | IN("check", "preflight", "verify-dod"))
    and (.branch | keel_branch) and (.branch as $b | $branches | index($b) != null)
    and (.tip | tip)
    and (if has("limit") then (.limit | limit_ok) else true end)
  elif .kind == "run" then only(["kind", "run", "branch", "tip"]) and needs(["run", "branch", "tip"])
    and (.run | whole("[a-z0-9][a-z0-9-]{0,31}"))
    and ($runs | type == "array" and all(.[]; run_entry))
    and (. as $a | ($runs | map(.id) | index($a.run)) != null)
    and (.branch | keel_branch) and (.branch as $b | $branches | index($b) != null)
    and (.tip | tip)
  else false end;
def action($i; $folders):
  if (type == "object" | not) then "action \($i) is not an object"
  elif ok(.id | whole("[a-z0-9][a-z0-9-]{0,24}")) | not then "action \($i): id must be [a-z0-9][a-z0-9-]{0,24}"
  elif ok(.label | str(1; 40)) | not then "action \($i): label must be 1-40 visible characters"
  elif has("level") | not then "action \($i): no level (predefined|normal|needs-review)"
  elif ok(.level | IN("predefined", "normal", "needs-review")) | not then "action \($i): level must be predefined|normal|needs-review"
  elif .level == "predefined" then
    if ok(.kind | IN(kinds[])) | not then "action \($i): a predefined kind must be one of \(kinds | join("|"))"
    elif .kind == "answer" and ok(.choices | type == "array" and any(.[]; type == "string" and contains("Owner (app):"))) then
      "action \($i): a choice must not hold the owner'"'"'s prefix Owner (app):"
    elif ok(del(.id, .label, .level) | predefined($folders)) | not then "action \($i): \(.kind) takes \(takes[.kind])"
    else null end
  elif ok(only(["id", "label", "level", "line", "folder", "why", "limit"]) and needs(["line", "folder", "why"])) | not then
    "action \($i): a \(.level) action is {id, label, level, line, folder, why, limit?}"
  elif .level == "normal" then "action \($i): a free line is always needs-review, never normal (the router never marks its own line normal)"
  elif ok(.line | str(1; 1000)) | not then "action \($i): line must be 1-1000 visible characters"
  elif .line | runs_script then "action \($i): the command is inline, never sh, bash, source or a file under .router/; a file holds only data the command reads"
  elif ok(.folder | IN($folders[])) | not then "action \($i): folder must be the main checkout or one of its worktrees (git worktree list)"
  elif ok(.why | str(1; 400)) | not then "action \($i): why must be 1-400 visible characters"
  elif has("limit") and (ok(.limit | limit_ok) | not) then "action \($i): limit must be whole minutes 1-240"
  else null end;
def required: fields - ["parent", "deps", "alert"];
def problem($id; $folders):
  (try ([.actions | to_entries[] | .key as $i | .value | action($i; $folders) | select(. != null)][0]) catch null) as $ap
  | if (type == "object" | not) then "the draft is not one JSON object"
  elif .schema != "item/v2" then "schema must be \"item/v2\" (an item/v1 draft is refused: write item/v2)"
  elif (keys - fields | length) > 0 then "unknown key: \(keys - fields | join(", "))"
  elif (needs(required) | not) then "missing: \(required - keys | join(", "))"
  elif .code != $id then "code must be \($id), the file name"
  elif ok(.type | IN(types[])) | not then "type must be \(types | join("|"))"
  elif has("parent") and (ok(.parent | whole(item_id) and . != $id) | not) then "parent must be another item code"
  elif .type == "epic" and has("parent") then "an epic has no parent"
  elif (.type == "wu" or .type == "step") and (has("parent") | not) then "a \(.type) needs its epic item as parent"
  elif has("deps") and (ok(.deps | list(8; whole(item_id)) and distinct and all(.[]; . != $id)) | not) then "deps must be 0-8 distinct item codes, never the item itself"
  elif has("deps") and .type != "wu" and (.deps | length) > 0 then "deps are for a wu only"
  elif ok(.status | IN(statuses[])) | not then "status must be one of \(statuses | join("|"))"
  elif ok(.name | str(1; 120)) | not then "name must be 1-120 visible characters"
  elif ok(.description | list(20; str(1; 400))) | not then "description must be 0-20 lines of 1-400 visible characters"
  elif ok(.badges | list(8; only(["text", "tone"]) and needs(["text", "tone"]) and (.text | str(1; 24)) and (.tone | tone)) and (map(.text) | distinct)) | not then
    "badges must be 0-8 of {text: 1-24 visible characters, tone: neutral|info|good|warn|bad}, texts distinct"
  elif ok(.links | list(8; link)) | not then "links must be 0-8 of {label, kind: doc, path, tip} | {label, kind: diff, branch} | {label, kind: web, url}"
  elif ok(.actions | type == "array" and length <= 6) | not then "actions must be a list of at most 6"
  elif ok(.actions | map(.id) | distinct) | not then "action ids must be distinct"
  elif $ap != null then $ap
  elif ok(.["needs-user"] | type == "boolean") | not then "needs-user must be true or false"
  elif has("alert") and (ok(.alert | only(["headline", "lines"]) and needs(["headline", "lines"]) and (.headline | str(1; 80))
    and (.lines | list(2; str(1; 200)) and length >= 1)) | not) then "alert must be {headline: 1-80, lines: 1 or 2 of 1-200 visible characters}"
  else null end;
if utf8bytelength > 8192 then "ERR the draft is over 8192 bytes"
else (try fromjson catch "\u0000") as $v
  | if ($v | type) == "string" and $v == "\u0000" then "ERR the draft is not one JSON value"
    else ($v | problem($id; $folders)) as $p
      | if $p != null then "ERR \($p)" else $v | tojson end
    end
end
'
# note/v1: the router's note draft, {schema, text}; prints the checked note as one compact line, or "ERR <why>".
note_check=$texts'
if utf8bytelength > 2048 then "ERR the draft is over 2048 bytes"
else (try fromjson catch "\u0000") as $v
  | if ($v | type) == "string" and $v == "\u0000" then "ERR the draft is not one JSON value"
    elif ($v | type) != "object" then "ERR the draft is not one JSON object"
    elif $v.schema != "note/v1" then "ERR schema must be \"note/v1\""
    elif (($v | keys) - ["schema", "text"] | length) > 0 then "ERR unknown key: \(($v | keys) - ["schema", "text"] | join(", "))"
    elif ($v | has("text") | not) then "ERR missing: text"
    elif ($v.text | clean and length >= 1 and length <= 400 | not) then "ERR text must be 1-400 visible characters"
    else {text: $v.text} | tojson end
end
'
# The owner's inbox (E-APPTALK.W3, DEC-90): the one way the app reaches a router started outside it.
inbox_line='
def blank: explode | all(.[]; . == 32 or . == 160 or . == 5760 or (. >= 8192 and . <= 8202) or . == 8239 or . == 8287 or . == 12288);
def said: clean and (blank | not) and length >= 1 and length <= 1000;
def answer_of($items; $item; $action):
  [($items[$item] // {}) | objects | .item | objects | .actions | arrays | .[]
   | objects | select(.id == $action and .level == "predefined" and .kind == "answer")][0];
# The run line the app writes (E-APPRUN.W2, rules 2, 11 and the app rule): its output is under the main
# checkout .router/out/, never a path a name could climb out of.
def out_path:
  type == "string" and length <= 400
  and startswith($root + "/.router/out/")
  and (.[($root | length) + 1:] | split("/") | all(.[]; . != "" and . != "." and . != ".."));
def run_body:
  (.[:-1] | split("\n")) as $ls
  | if ($ls | length) > 11 then "ERR it holds more than eleven lines"
    elif ($ls | any(.[]; clean | not)) then "ERR it holds a control or format character, or bytes that are not UTF-8"
    elif ($ls[1:] | any(.[]; (startswith("| ") | not) or (length > 200))) then
      "ERR a tail line is not \"| \" and at most 200 characters"
    elif ($ls[0] | startswith("Owner (app): ")) then "ERR an owner line in a file named for a run"
    elif ($ls[0] | startswith("App: run ") | not) then "ERR it is not a run line"
    else ($ls[0][9:] | [capture("\\A(?<item>[a-z0-9][a-z0-9-]{0,40}) (?<action>[a-z0-9][a-z0-9-]{0,24}) (?<rest>.*)\\z")] | first) as $p
      | if $p == null then "ERR it is not a start or end line"
        elif ($p.rest | startswith("started: output ")) then
          ($p.rest[16:]) as $out
          | if ($out | out_path) then "OK \($ls | join("\n"))" else "ERR its output is not under \($root)/.router/out/" end
        elif ($p.rest | startswith("ended: ")) then
          ($p.rest[7:] | [capture("\\A(?<state>done|failed|timed-out|stopped|not-started|lost) exit (?<code>none|[0-9]{1,3}) after (?<secs>[0-9]{1,9})s; output (?<out>.*)\\z")] | first) as $e
          | if $e == null then "ERR it is not an end line: ended: <state> exit <0-255|none> after <seconds>s; output <path>"
            elif ($e.code != "none" and (($e.code | tonumber) > 255)) then "ERR the exit code is over 255"
            elif ($e.out | out_path | not) then "ERR its output is not under \($root)/.router/out/"
            else "OK \($ls | join("\n"))" end
        else "ERR it is not a start or end line" end
    end;
(($store[0] // {}) | if type == "object" and (.items | type) == "object" then .items else {} end) as $items
| if (endswith("\n") | not) then "ERR it does not end with a newline"
  elif $kind == "r" then run_body
  elif (.[:-1] | contains("\n")) then "ERR it holds more than one line"
  elif (.[:-1] | clean | not) then "ERR it holds a control or format character, or bytes that are not UTF-8"
  elif (.[:-1] | startswith("Owner (app): ") | not) then "ERR it is not an owner line"
  else .[:-1] as $line | ($line[13:] | [capture("\\A(?<item>[a-z0-9][a-z0-9-]{0,40}) (?<action>[a-z0-9][a-z0-9-]{0,24}): (?<said>.*)\\z")] | first) as $p
    | if $p == null then "ERR it is not an answer or a message"
      elif $p.item == "message" then
        if $kind != "m" then "ERR a message in a file named for an answer"
        elif ($p.action | whole("m[0-9]{1,9}") | not) then "ERR the message id is not m and 1-9 digits"
        elif ($p.said | said | not) then "ERR the message is not 1-1000 visible characters"
        else "OK \($line)" end
      elif $kind != "a" then "ERR an answer in a file named for a message"
      else answer_of($items; $p.item; $p.action) as $a
        | if $a == null then "ERR no answer action \($p.action) on item \($p.item) in the store"
          elif (($a.choices // []) | index([$p.said])) != null then "OK \($line)"
          elif $a.typed != true then "ERR the answer is not one of the action choices"
          elif ($p.said | said | not) then "ERR the typed answer is not 1-1000 visible characters"
          else "OK \($line)" end
      end
  end
'
inbox_uid=
# Refuse the wait: nothing printed, nothing moved (exit 2).
inbox_no() { die "inbox refused: $*"; }
# <uid> <mode, last three octal digits> <links> <size> <inode> of the path itself, never followed;
# with -L as $2, of what it names (an open descriptor's /dev/fd/<n>).
inbox_st() {
  st_out=$(stat ${2:-} -c '%u %a %h %s %i' "$1" 2>/dev/null || stat ${2:-} -f '%u %Lp %l %z %i' "$1") || inbox_no "cannot stat $1"
  set -- $st_out
  st_uid=$1 st_links=$3 st_size=$4 st_ino=$5
  st_mode=$2
  while [ "${#st_mode}" -gt 3 ]; do st_mode=${st_mode#?}; done
}
# A folder on the way: a directory, no symlink, the user's, written by no one else; $2 its exact mode, if any.
inbox_dir() {
  [ ! -L "$1" ] || inbox_no "$1 is a symlink"
  [ -d "$1" ] || inbox_no "$1 is not a directory"
  inbox_st "$1"
  [ "$st_uid" = "$inbox_uid" ] || inbox_no "$1 is not yours"
  g=${st_mode#?} g=${g%?} o=${st_mode#??}
  case "$g$o" in *[2367]*) inbox_no "$1 can be written by others";; esac
  [ -z "${2:-}" ] || [ "$st_mode" = "$2" ] || inbox_no "$1 is not $2"
}
# The folder from HOME down; the router, key, inbox, read and refused folders are made 0700 when missing,
# once the app's own folder stands.
inbox_folder() {
  inbox_dir "$HOME"
  p=$HOME
  for s in $INBOX_STEPS; do
    p=$p/$(printf '%s' "$s" | tr '+' ' ')
    case "$p" in "$INBOX_BASE"/*) [ -e "$p" ] || [ -L "$p" ] || mkdir -m 700 "$p" 2>/dev/null || true;; esac
    [ -e "$p" ] || [ -L "$p" ] || inbox_no "$p is missing: open the app once"
    inbox_dir "$p"
  done
  inbox_dir "$INBOX" 700
  for p in "$INBOX/read" "$INBOX/refused"; do
    [ -e "$p" ] || [ -L "$p" ] || mkdir -m 700 "$p" 2>/dev/null || true
    inbox_dir "$p" 700
  done
}
inbox_name_ok() { expr "$1" : '[0-9]\{13\}-[amr]-[0-9a-f]\{8\}\.line$' >/dev/null; }
# Refuse one file: moved to refused/ with its why beside it; one line names it, never its content.
inbox_refuse() {
  f=$1 name=$2 why=$3
  shown="a file"
  ! inbox_name_ok "$name" || shown=$name
  if [ ! -e "$INBOX/refused/$name" ] && [ ! -L "$INBOX/refused/$name" ] && mv "$f" "$INBOX/refused/$name" 2>/dev/null; then
    if inbox_name_ok "$name"; then
      w=$(mktemp "$INBOX/refused/.why.XXXXXX") && printf '%s\n' "$why" > "$w" && mv -f "$w" "$INBOX/refused/$name.why" || true
    fi
    echo "REFUSED $shown: $why"
    taken=$((taken + 1))
  fi
}
# Take one file: checked through one open descriptor, moved to read/, its line printed.
inbox_take() {
  f=$1 name=$2
  if [ -L "$f" ]; then inbox_refuse "$f" "$name" "it is a symlink"; return; fi
  if [ ! -f "$f" ]; then inbox_refuse "$f" "$name" "it is not a regular file"; return; fi
  inbox_name_ok "$name" || { inbox_refuse "$f" "$name" "its name is not <ms>-<a|m|r>-<8 hex>.line"; return; }
  # The name's seconds in base 10: a leading 0 would read as octal in $(( )) (review round 1, I1).
  secs=${name%%-*} secs=${secs%???}
  while [ "${secs#0}" != "$secs" ]; do secs=${secs#0}; done
  age=$(( $(date +%s) - ${secs:-0} ))
  if [ "$age" -gt 1800 ]; then inbox_refuse "$f" "$name" "it was written more than 30 minutes ago: send it again"; return; fi
  if [ "$age" -lt -60 ]; then inbox_refuse "$f" "$name" "its time is in the future"; return; fi
  inbox_st "$f"
  [ "$st_uid" = "$inbox_uid" ] || { inbox_refuse "$f" "$name" "it is not yours"; return; }
  [ "$st_mode" = 600 ] || { inbox_refuse "$f" "$name" "it is not 0600"; return; }
  [ "$st_links" = 1 ] || { inbox_refuse "$f" "$name" "it has more than one link"; return; }
  [ "$st_size" -le 8192 ] || { inbox_refuse "$f" "$name" "it is over 8192 bytes"; return; }
  ino=$st_ino
  # Opened read-write: a FIFO swapped in after the checks above opens at once instead of blocking the wait
  # forever, and the descriptor's own inode below refuses it (review round 1, I2). A name gone by then is made
  # as an empty file, and refused the same way.
  exec 4<> "$f" || { inbox_refuse "$f" "$name" "it cannot be opened"; return; }
  inbox_st /dev/fd/4 -L
  if [ -L "$f" ] || [ "$st_ino" != "$ino" ]; then exec 4<&-; inbox_refuse "$f" "$name" "it changed while it was opened"; return; fi
  kind=${name#*-} kind=${kind%%-*}
  inbox_store_now
  out=$(head -c 8193 <&4 | jq -R -s -r --arg kind "$kind" --arg root "$root" --slurpfile store /dev/fd/5 "$texts$inbox_line" 5<<STORE
$inbox_store
STORE
  ) || out="ERR it could not be read"
  # The open file itself, after the read: still the one checked, of one link, 0600 and the user's.
  inbox_st /dev/fd/4 -L
  exec 4<&-
  [ "$st_ino" = "$ino" ] || { inbox_refuse "$f" "$name" "it changed while it was read"; return; }
  [ "$st_uid" = "$inbox_uid" ] || { inbox_refuse "$f" "$name" "it is not yours"; return; }
  [ "$st_mode" = 600 ] || { inbox_refuse "$f" "$name" "it is not 0600"; return; }
  [ "$st_links" = 1 ] || { inbox_refuse "$f" "$name" "it has more than one link"; return; }
  case "$out" in
    "OK Owner (app): "*|"OK App: run "*) ;;
    ERR\ *) inbox_refuse "$f" "$name" "${out#ERR }"; return ;;
    *) inbox_refuse "$f" "$name" "it could not be read"; return ;;
  esac
  # A run line carries its 0-10 "| " tail lines; an owner line is one line (the -r- body is the one exception).
  if [ "$kind" != r ]; then
    case "$out" in *"$nl"*) inbox_refuse "$f" "$name" "it holds more than one line"; return ;; esac
  fi
  # The move is the ack: a wait that loses it to another prints nothing.
  [ ! -e "$INBOX/read/$name" ] && [ ! -L "$INBOX/read/$name" ] || { inbox_refuse "$f" "$name" "a file of that name was already read"; return; }
  mv "$f" "$INBOX/read/$name" 2>/dev/null || return 0
  inbox_st "$INBOX/read/$name"
  if [ "$st_ino" != "$ino" ]; then inbox_refuse "$INBOX/read/$name" "$name" "it changed while it was read"; return; fi
  printf '%s\n' "${out#OK }"
  taken=$((taken + 1))
}
# The items' codes and actions as the store holds them at this poll, read once and only when a file reaches the line
# check (review round 1, I3: an empty inbox reads no store), with sqlite3 -readonly: {items: {<code>: {item: {actions}}}},
# which the unchanged answer check reads. No store, a link, another schema or an unreadable file holds no item, so no
# answer passes. Nothing is written, and the store reaches the check through a descriptor, never a file.
inbox_store_now() {
  [ -z "$inbox_store" ] || return 0
  inbox_store='{}'
  ! store_link "$root" >/dev/null || return 0
  [ -f "$DB" ] && [ -s "$DB" ] || return 0
  g=$(store_schema -readonly "$DB") || return 0
  [ "$g" = 1 ] || return 0
  rows=$(printf '%s\n' "SELECT code, actions FROM items WHERE removed_at IS NULL ORDER BY id;" | sq -readonly -json "$DB" 2>/dev/null) || return 0
  inbox_store=$(printf '%s' "$rows" | jq -c -s '{items: ((.[0] // []) | map({key: .code, value: {item: {actions: (try (.actions | fromjson) catch [])}}}) | from_entries)}' 2>/dev/null) || inbox_store='{}'
}
inbox_end() {
  [ -f "$INBOX/.listening" ] && [ ! -L "$INBOX/.listening" ] || return 0
  [ "$(jq -r '.pid // empty' "$INBOX/.listening" 2>/dev/null)" = "$$" ] || return 0
  e=$(mktemp "$INBOX/.end.XXXXXX") || return 0
  jq -nc --argjson pid "$$" --argjson ended "$(date +%s)" '{pid: $pid, ended: $ended}' > "$e" && mv -f "$e" "$INBOX/.listening" || true
}
inbox_wait() {
  cap=${ROUTER_APP_INBOX_MAX:-6600}
  poll=${ROUTER_APP_INBOX_POLL:-2}
  expr "$cap" : '[0-9]\{1,7\}$' >/dev/null || die "ROUTER_APP_INBOX_MAX must be a number of seconds: $cap"
  expr "$poll" : '[1-9][0-9]\{0,6\}$' >/dev/null || die "ROUTER_APP_INBOX_POLL must be a positive number of seconds: $poll"
  case "${HOME:-}" in /*) ;; *) die "HOME must be an absolute path" ;; esac
  case "$HOME/" in */../*|*/./*|*//*) die "HOME must be a plain absolute path: $HOME" ;; esac
  HOME=${HOME%/}
  inbox_uid=$(id -u)
  common=$(git -C "$PWD" rev-parse --path-format=absolute --git-common-dir) || fail "not inside a git checkout: $PWD"
  root=$(cd "$(dirname "$common")" && pwd -P) || fail "cannot read the main checkout"
  if command -v shasum >/dev/null 2>&1; then key=$(printf '%s' "$root" | shasum -a 256); else key=$(printf '%s' "$root" | sha256sum); fi
  key=$(printf '%s' "$key" | cut -c1-12)
  expr "$key" : '[0-9a-f]\{12\}$' >/dev/null || fail "cannot hash $root"
  # Electron's userData for productName Keel: one place per system, no override.
  if [ "$(uname -s)" = Darwin ]; then
    INBOX_STEPS="Library Application+Support Keel router $key inbox"
    INBOX_BASE=$HOME/Library/Application\ Support/Keel
  else
    INBOX_STEPS=".config Keel router $key inbox"
    INBOX_BASE=$HOME/.config/Keel
  fi
  INBOX=$INBOX_BASE/router/$key/inbox
  DB=$root/.router/app/store.db
  inbox_folder
  started=$(ps -o lstart= -p $$ 2>/dev/null | tr -s ' ' | sed 's/^ //;s/ $//') || started=
  l=$(mktemp "$INBOX/.listen.XXXXXX") || fail "cannot write in $INBOX"
  jq -nc --argjson pid "$$" --arg started "$started" --argjson since "$(date +%s)" '{pid: $pid, started: $started, since: $since}' > "$l" \
    || fail "cannot write $l"
  mv -f "$l" "$INBOX/.listening" || fail "cannot place $INBOX/.listening"
  trap 'inbox_end' EXIT
  trap 'exit 1' INT TERM HUP
  t0=$(date +%s)
  while :; do
    inbox_folder
    inbox_store=
    taken=0
    for f in "$INBOX"/*; do
      [ -e "$f" ] || [ -L "$f" ] || continue
      name=${f##*/}
      case "$name" in read|refused) [ ! -L "$f" ] && [ -d "$f" ] && continue ;; esac
      inbox_take "$f" "$name"
    done
    [ "$taken" -eq 0 ] || exit 0
    waited=$(( $(date +%s) - t0 ))
    if [ "$waited" -ge "$cap" ]; then
      echo "TIMEOUT kind=app-inbox waited=$((waited / 60))m"
      exit 1
    fi
    sleep "$poll"
  done
}
if [ "${1:-}" = inbox ]; then
  [ $# -eq 2 ] && [ "$2" = wait ] || die "inbox wait"
  inbox_wait
fi

# The store's place, found from git (from any worktree): the main checkout's .router/app.
store_place() {
  common=$(git -C "$PWD" rev-parse --path-format=absolute --git-common-dir) \
    || fail "not inside a git checkout: $PWD"
  ROOT=$(dirname "$common")
  APP=$ROOT/.router/app
  DB=$APP/store.db
  LOCK=$APP/.lock
}
no_links() {
  ! l=$(store_link "$ROOT") || die "$l is a symlink; refused"
}
# store.db must hold meta schema 1, or be absent or empty; anything else is left as it is. $1: -readonly for show
# items (no lock); the writer, under the lock, opens it read-write, so a hot journal a killed write left is rolled
# back by this first read (a read-only open cannot roll it back and fails: review round 1, I1).
store_guard() {
  [ -s "$DB" ] || return 0
  if g=$(store_schema "${1:-}" "$DB"); then
    [ "$g" = 1 ] || fail "$DB holds schema '${g:-none}', not 1; move it aside"
  elif [ -n "${1:-}" ] && [ -s "$DB-journal" ]; then
    fail "$DB-journal holds a write that was cut off; the next change rolls it back ($g)"
  else
    fail "$DB is not a store this script reads ($g); move it aside"
  fi
}
# One read transaction ($1 the open flags, the SQL on stdin, BEGIN ... COMMIT), its rows as one JSON array: each
# SELECT tags its rows with t, since sqlite3 -json prints nothing for an empty result.
store_read() {
  sq $1 -json "$DB" 2>&1
}
# The columns of an items row as the readers take it.
item_cols='id, code, type, parent_id, path, name, description, status, needs_user, links, actions, deps, created_at, updated_at, removed_at'

# show items: read-only, no lock, nothing made. One compact JSON line per item on Items: its item/v2 body
# plus id, created_at and updated_at, in creation order. No store or no run: nothing printed, exit 0.
show_items() {
  store_place
  no_links
  [ -e "$DB" ] || exit 0
  [ -f "$DB" ] || fail "$DB is not a regular file"
  [ -s "$DB" ] || exit 0
  store_guard -readonly
  # one read transaction (review round 1, I7): the state, the items on Items with their parents, and their badges
  raw=$(printf '%s\n' 'BEGIN;' \
    "SELECT 's' AS t, run FROM router_state WHERE one = 1;" \
    "SELECT 'r' AS t, $item_cols FROM items WHERE removed_at IS NULL OR id IN (SELECT parent_id FROM items WHERE removed_at IS NULL) ORDER BY id;" \
    "SELECT 'b' AS t, item_id, text, tone, pos FROM item_badges WHERE item_id IN (SELECT id FROM items WHERE removed_at IS NULL) ORDER BY item_id, pos;" \
    'COMMIT;' | store_read -readonly) || fail "cannot read $DB: $raw"
  printf '%s' "$raw" | jq -c -s "$wire_def"'
    [.[][]] as $all
    | if ([$all[] | select(.t == "s")] | length) == 0 then empty
      else [$all[] | select(.t == "r")] as $rows | [$all[] | select(.t == "b")] as $badges
        | $rows[] | select(.removed_at == null) | body($rows; $badges; .) + {id, created_at, updated_at}
      end' || fail "cannot read $DB"
  exit 0
}
if [ "${1:-}" = show ]; then
  [ $# -eq 2 ] && [ "$2" = items ] || die "show items"
  show_items
fi

change=$(jq -nr "$check" --args -- "$@") || fail "jq could not check the words"
case "$change" in
  ERR\ *) die "${change#ERR }" ;;
  "{"*) ;;
  *) fail "jq printed no change" ;;
esac
case "$change" in *"$nl"*) fail "jq printed more than one line" ;; esac

# The longest line this change can make: the longest run id (32 + 1 + 15 + 1 + 10), a 12-digit n
# and the 25-byte date. Over 1,024 bytes it is refused here, before the lock.
bytes=$(jq -nr --argjson c "$change" \
  '{run: ("x" * 59), n: 999999999999, at: ("x" * 25)} + ($c | del(.name, .text)) | tojson | utf8bytelength') \
  || fail "jq could not measure the line"
[ "$bytes" -le 1024 ] || die "the line would be $bytes bytes; the cap is 1024"

store_place
for p in "$ROOT/.router" "$APP"; do
  [ ! -L "$p" ] || die "$p is a symlink; refused"
done
mkdir -p "$APP" || fail "cannot create $APP"
no_links
[ -d "$APP" ] || fail "$APP is not a directory"
[ ! -e "$DB" ] || [ -f "$DB" ] || fail "$DB is not a regular file"

# A draft (item put, item note): opened once, through one descriptor, on fd 3. The path must be a regular file,
# no symlink on the way, the open file the same inode with one link, at most $2 bytes; head bounds what jq reads,
# whatever the file grows to after the size check.
open_draft() {
  DRAFTS=$APP/$1
  DRAFT=$DRAFTS/$id.json
  [ ! -L "$DRAFTS" ] || die "$DRAFTS is a symlink; refused"
  [ ! -L "$DRAFT" ] || die "$DRAFT is a symlink; refused"
  [ -e "$DRAFT" ] || die "no draft at $DRAFT"
  [ -f "$DRAFT" ] || die "$DRAFT is not a regular file"
  exec 3< "$DRAFT" || die "cannot open $DRAFT"
  # the open file must be the checked path (GNU stat first; BSD stat refuses -c)
  path_ino=$(stat -c %i "$DRAFT" 2>/dev/null || stat -f %i "$DRAFT") || fail "cannot stat $DRAFT"
  fd=$(stat -L -c '%i %h %s' - <&3 2>/dev/null || stat -L -f '%i %l %z' <&3) || fail "cannot stat the open draft"
  [ ! -L "$DRAFT" ] && [ "${fd%% *}" = "$path_ino" ] || die "$DRAFT changed while it was opened; refused"
  rest=${fd#* }
  [ "${rest%% *}" = 1 ] || die "$DRAFT has more than one link; refused"
  size=${rest#* }
  [ "$size" -le "$2" ] || die "the draft is $size bytes; the cap is $2"
}
# The draft, checked with no lock and nothing written; the checked copy, not the draft, is what the store keeps.
item=null
note=null
case "$change" in
  '{"op":"item",'*)
    id=$(printf '%s' "$change" | jq -r .id) || fail "jq could not read the id"
    open_draft items 8192
    folders=$(git -C "$ROOT" worktree list --porcelain | jq -R -s -c '[split("\n")[] | select(startswith("worktree ")) | .[9:]]') \
      || fail "cannot list the worktrees of $ROOT"
    # E-APPRUN.W2: a keel or run action names a branch git lists; a run names an id in main's committed list.
    branches=$(git -C "$ROOT" branch --format='%(refname:short)' 2>/dev/null | jq -R -s -c 'split("\n") | map(select(length > 0))') \
      || fail "cannot list the branches of $ROOT"
    runs=$(git -C "$ROOT" show main:.keel/runs.json 2>/dev/null | jq -c 'if type == "array" then . else [] end' 2>/dev/null) \
      || runs='[]'
    [ -n "$runs" ] || runs='[]'
    item=$(head -c 8193 <&3 | jq -R -s -r --arg id "$id" --argjson folders "$folders" --argjson branches "$branches" --argjson runs "$runs" "$item_check") \
      || fail "jq could not check $DRAFT"
    exec 3<&-
    case "$item" in
      ERR\ *) die "${item#ERR }" ;;
      "{"*) ;;
      *) fail "jq printed no item" ;;
    esac
    case "$item" in *"$nl"*) fail "jq printed more than one line" ;; esac
    ;;
  '{"op":"item-note",'*)
    id=$(printf '%s' "$change" | jq -r .id) || fail "jq could not read the id"
    open_draft notes 2048
    note=$(head -c 2049 <&3 | jq -R -s -r "$note_check") || fail "jq could not check $DRAFT"
    exec 3<&-
    case "$note" in
      ERR\ *) die "${note#ERR }" ;;
      "{"*) ;;
      *) fail "jq printed no note" ;;
    esac
    case "$note" in *"$nl"*) fail "jq printed more than one line" ;; esac
    ;;
esac

# Take the lock: up to 100 tries 0.05 s apart.
tries=0
until mkdir "$LOCK" 2>/dev/null; do
  tries=$((tries + 1))
  [ "$tries" -lt 100 ] || fail "LOCKED $LOCK: remove it if no router-app.sh runs"
  sleep 0.05
done
mkdir "$LOCK/$$" || { rmdir "$LOCK" 2>/dev/null; fail "cannot mark $LOCK"; }
# Only a lock still holding this pid's mark is released; one the owner removed is left alone.
trap 'rmdir "$LOCK/$$" 2>/dev/null && rmdir "$LOCK" 2>/dev/null; :' EXIT
trap 'exit 1' INT TERM HUP
no_links
[ ! -e "$DB" ] || [ -f "$DB" ] || fail "$DB is not a regular file"

at=$(date +%Y-%m-%dT%H:%M:%S%z | sed 's/\(..\)$/:\1/')
run=
case "$change" in
  '{"op":"start",'*) run=$(printf '%s' "$change" | jq -r .name).$(date +%Y%m%d-%H%M%S).$$ ;;
esac

# The store as it stands: its schema judged (read-write: a hot journal is rolled back), then, in one read
# transaction, only what the verb judges by (review round 1, I8): the router state; for a verb on an item code, that
# item's row; for item put and item del also its parent (the one it has), the new parent and the deps the draft
# names, its descendants (removed ones too: their paths move with it), its badges and the count on Items.
store_guard
raw=
if [ -s "$DB" ]; then
  reads=$(jq -nr --argjson c "$change" --argjson item "$item" --arg cols "$item_cols" "$sql_def"'
    def ofcode($x): "(SELECT id FROM items WHERE code = \($x | sql))";
    ($c.id // null) as $code
    | ["BEGIN;", "SELECT \u0027s\u0027 AS t, run, n, \"values\", alerts, sync_since FROM router_state WHERE one = 1;"]
      + (if $code == null then []
         elif $c.op == "item" or $c.op == "item-del" then
           ([$code] + (if $item == null then [] else [($item.parent // empty)] + ($item.deps // []) end) | map(sql) | join(", ")) as $codes
           | ["SELECT \u0027r\u0027 AS t, \($cols) FROM items WHERE code IN (\($codes)) OR id = (SELECT parent_id FROM items WHERE code = \($code | sql)) OR EXISTS (SELECT 1 FROM json_each(items.path) WHERE json_each.value = \(ofcode($code))) ORDER BY id;",
              "SELECT \u0027b\u0027 AS t, item_id, text, tone, pos FROM item_badges WHERE item_id = \(ofcode($code)) ORDER BY pos;",
              "SELECT \u0027c\u0027 AS t, count(*) AS n FROM items WHERE removed_at IS NULL;"]
         else ["SELECT \u0027r\u0027 AS t, \($cols) FROM items WHERE code = \($code | sql);"] end)
      + ["COMMIT;"]
    | join("\n")') || fail "jq could not build the read"
  raw=$(printf '%s\n' "$reads" | store_read "") || fail "cannot read $DB: $raw"
fi

# The checks and the fold, by jq: it prints "ERR <why>", or "OK <run> <n>", the change's line and the SQL
# of the change (one statement a line). The store comes in on stdin (up to a few hundred KB: no argument).
fold='
def S: "(SELECT max(seq) FROM changes)";
def ofcode($c): "(SELECT id FROM items WHERE code = \($c | sql))";
def opt: if . == null then "NULL" else sql end;
def lit: tojson | sql;
def lines_sql: if length == 0 then "\u0027\u0027" else map(sql) | join(" || char(10) || ") end;
def worker_key: test("\\Aworker/[a-z0-9][a-z0-9-]*\\z");
[.[][]] as $raw
| ([$raw[] | select(.t == "s")] | first) as $s0
| (if ($s0 | type) == "object" and ($s0 | has("run")) and ($s0 | has("n")) then $s0 else null end) as $s
| (if $s == null then [] else [$raw[] | select(.t == "r")] end) as $rows
| (if $s == null then [] else [$raw[] | select(.t == "b")] end) as $badges
| ([$raw[] | select(.t == "c") | .n] | first // 0) as $count
| def rowof($code): $rows | map(select(.code == $code)) | first;
  def vis: $rows | map(select(.removed_at == null));
  def put_x:
    $item as $it
    | rowof($it.code) as $old
    | ($it.parent // null) as $pc
    | (if $pc == null then null else (vis | map(select(.code == $pc)) | first) end) as $pr
    | (if $pr == null then [] else (($pr.path | fromjson) + [$pr.id]) end) as $newpath
    | (if $old == null then 0 else ([vis[] | (.path | fromjson) as $p | ($p | index($old.id)) as $i | select($i != null) | ($p | length) - $i] | max // 0) end) as $height
    | ($it.deps // []) as $deps
    | ([$deps[] | . as $d | (rowof($d)) as $r | select($r == null or $r.type != "wu" or $pr == null or $r.parent_id != $pr.id) | $d] | first) as $bad_dep
    | if $pc != null and $pr == null then "ERR no item \($pc) on Items to be the parent; put it first"
      elif ($it.type == "wu" or $it.type == "step") and $pr.type != "epic" then "ERR a \($it.type) goes under an epic item: \($pc) is a \($pr.type)"
      elif $old != null and $pr != null and ($pr.id == $old.id or (($pr.path | fromjson) | index($old.id)) != null) then "ERR parent \($pc) would make a cycle"
      elif ($newpath | length) + 1 + $height > 3 then "ERR an item tree is at most three levels deep"
      elif $old != null and $it.type != "epic" and ([vis[] | select(.parent_id == $old.id and (.type == "wu" or .type == "step"))] | length) > 0 then "ERR \($it.code) holds wu or step items; its type must stay epic"
      elif ($old == null or $old.removed_at != null) and $count >= 100 then "ERR Items holds 100 items; del one first"
      elif $bad_dep != null then "ERR dep \($bad_dep) must be a wu under the same epic item"
      else
        (if $old == null then {created: [null, ($it | del(.alert))]}
         else (if $old.removed_at != null then {restored: [null, $at]} else {} end) + changed(body($rows; $badges; $old); $it) end) as $ch
        | ofcode($it.code) as $me
        | (if $pc == null then "NULL" else ofcode($pc) end) as $parent_sql
        | ($it.description | lines_sql) as $desc_sql
        | (if $it["needs-user"] then 1 else 0 end) as $nu
        | ([$it.badges | to_entries[] | "INSERT INTO item_badges(item_id, text, tone, pos) VALUES (\($me), \(.value.text | sql), \(.value.tone | sql), \(.key));"]) as $badge_rows
        | (if $old == null then
             ["INSERT INTO items(code, type, parent_id, path, name, description, status, needs_user, links, actions, deps, created_at, updated_at, removed_at, created_seq, updated_seq) VALUES (\($it.code | sql), \($it.type | sql), \($parent_sql), \($newpath | lit), \($it.name | sql), \($desc_sql), \($it.status | sql), \($nu), \($it.links | lit), \($it.actions | lit), \($deps | lit), \($at | sql), \($at | sql), NULL, \(S), \(S));"] + $badge_rows
           elif ($ch | length) > 0 then
             ["UPDATE items SET type = \($it.type | sql), parent_id = \($parent_sql), path = \($newpath | lit), name = \($it.name | sql), description = \($desc_sql), status = \($it.status | sql), needs_user = \($nu), links = \($it.links | lit), actions = \($it.actions | lit), deps = \($deps | lit), updated_at = \($at | sql), updated_seq = \(S), removed_at = NULL WHERE code = \($it.code | sql);"]
             + (if $ch | has("badges") then ["DELETE FROM item_badges WHERE item_id = \($me);"] + $badge_rows else [] end)
           else [] end) as $row_sql
        | (if $old != null and ($old.path | fromjson) != $newpath then
             [$rows[] | select(.id != $old.id) | (.path | fromjson) as $p | ($p | index($old.id)) as $i | select($i != null)
              | "UPDATE items SET path = \(($newpath + $p[$i:]) | lit) WHERE code = \(.code | sql);"]
           else [] end) as $desc_paths
        | {pre: [],
           post: ($row_sql
             + (if ($ch | length) > 0 then ["INSERT INTO item_changelog(item_id, seq, at, changes) VALUES (\($me), \(S), \($at | sql), \($ch | lit));"] else [] end)
             + (if $it | has("alert") then ["INSERT INTO item_history(item_id, seq, at, kind, by, text) VALUES (\($me), \(S), \($at | sql), \("alert" | sql), \("router" | sql), \($it.alert | lit));"] else [] end)
             + $desc_paths)}
      end;
  def del_x:
    rowof($c.id) as $old
    | ([vis[] | select(.parent_id == $old.id) | .code]) as $kids
    | if $old != null and $old.removed_at == null and ($kids | length) > 0 then "ERR \($c.id) is the parent of \($kids | join(", ")); del them first"
      elif $old != null and $old.removed_at == null then
        {pre: [],
         post: ["UPDATE items SET removed_at = \($at | sql), updated_at = \($at | sql), updated_seq = \(S) WHERE code = \($c.id | sql);",
                "INSERT INTO item_changelog(item_id, seq, at, changes) VALUES (\(ofcode($c.id)), \(S), \($at | sql), \({removed: [null, $at]} | lit));"]}
      else {pre: [], post: []} end;
  def history_x($by; $text; $kind):
    if rowof($c.id) == null then "ERR no item \($c.id) in the store"
    else {pre: [], post: ["INSERT INTO item_history(item_id, seq, at, kind, by, text) VALUES (\(ofcode($c.id)), \(S), \($at | sql), \($kind | sql), \($by | sql), \($text | sql));"]} end;
  def extras:
    if $c.op == "start" then {pre: ["INSERT INTO runs(run, router, started) VALUES (\($run | sql), \($c.name | sql), \($at | sql));"],
      post: ["UPDATE item_workers SET to_seq = \(S) WHERE to_seq IS NULL;"]}
    elif $c.op == "item" then put_x
    elif $c.op == "item-del" then del_x
    elif $c.op == "item-note" then history_x("router"; $note.text; "note")
    elif $c.op == "note" then history_x($c.value.by; $c.text; "note")
    elif $c.op == "item-worker" then
      if rowof($c.id) == null then "ERR no item \($c.id) in the store"
      else {pre: [], post: ["UPDATE item_workers SET to_seq = \(S) WHERE worker = \($c.value | sql) AND to_seq IS NULL;",
                            "INSERT INTO item_workers(item_id, worker, from_seq, to_seq) VALUES (\(ofcode($c.id)), \($c.value | sql), \(S), NULL);"]} end
    elif $c.op == "del" and ($c.key | worker_key) then
      {pre: [], post: ["UPDATE item_workers SET to_seq = \(S) WHERE worker = \($c.key[7:] | sql) AND to_seq IS NULL;"]}
    else {pre: [], post: []} end;
  if $c.op != "start" and $s == null then "ERR no run; start first"
  else extras as $x
    | if ($x | type) == "string" then $x
      else
        (if $c.op == "start" then {run: $run, n: 1} else {run: $s.run, n: ($s.n + 1)} end) as $r
        | (if $c.op == "start" then {values: {}, alerts: [], sync: $at}
           else {values: ($s.values | fromjson), alerts: ($s.alerts | fromjson), sync: $s.sync_since}
             | if $c.op == "set" then .values += {($c.key): $c.value}
               elif $c.op == "del" then .values |= del(.[$c.key])
               elif $c.op == "alert" then .alerts = ((.alerts + [{n: $r.n, at: $at} + $c.value]) | .[-20:])
               elif $c.op == "sync" then .sync = (if $c.value == "begin" then $at else null end)
               else . end end) as $ns
        | ({run: $r.run, n: $r.n, at: $at} + ($c | del(.name, .text))) as $line
        | ("INSERT INTO changes(run, n, at, op, code, key, line) VALUES (\($r.run | sql), \($r.n), \($at | sql), \($c.op | sql), \($c.id | opt), \($c.key | opt), \($line | lit));") as $change_sql
        | ("INSERT INTO router_state(one, seq, run, n, \"values\", alerts, sync_since) VALUES (1, \(S), \($r.run | sql), \($r.n), \($ns.values | lit), \($ns.alerts | lit), \($ns.sync | opt)) ON CONFLICT(one) DO UPDATE SET seq = excluded.seq, run = excluded.run, n = excluded.n, \"values\" = excluded.\"values\", alerts = excluded.alerts, sync_since = excluded.sync_since;") as $state_sql
        | ["OK \($r.run) \($r.n)", ($line | tojson), (($x.pre + [$change_sql] + $x.post + [$state_sql]) | join("\n"))] | join("\n")
      end
  end
'
out=$(printf '%s' "$raw" | jq -s -r --argjson c "$change" --arg at "$at" --arg run "$run" --argjson item "$item" --argjson note "$note" \
  "$texts$sql_def$changelog_def$wire_def$fold") || fail "cannot read $DB (the store is left as it was)"
case "$out" in ERR\ *) die "${out#ERR }" ;; "OK "*) ;; *) fail "jq printed no change" ;; esac
head=${out%%"$nl"*}
rest=${out#*"$nl"}
body_sql=${rest#*"$nl"}
run=${head#OK } n=${run##* } run=${run% *}

# The schema, made when absent (CREATE IF NOT EXISTS); the change lands whole or not at all.
ddl='
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
INSERT OR IGNORE INTO meta(key, value) VALUES ('"'schema', '1'"');
CREATE TABLE IF NOT EXISTS runs(run TEXT PRIMARY KEY, router TEXT NOT NULL, started TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS changes(seq INTEGER PRIMARY KEY AUTOINCREMENT, run TEXT NOT NULL REFERENCES runs(run), n INTEGER NOT NULL, at TEXT NOT NULL, op TEXT NOT NULL, code TEXT, key TEXT, line TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, type TEXT NOT NULL CHECK (type IN ('"'epic','wu','step','notice'"')), parent_id INTEGER REFERENCES items(id), path TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL, status TEXT NOT NULL, needs_user INTEGER NOT NULL CHECK (needs_user IN (0,1)), links TEXT NOT NULL, actions TEXT NOT NULL, deps TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT, created_seq INTEGER NOT NULL REFERENCES changes(seq), updated_seq INTEGER NOT NULL REFERENCES changes(seq));
CREATE TABLE IF NOT EXISTS item_badges(item_id INTEGER NOT NULL REFERENCES items(id), text TEXT NOT NULL, tone TEXT NOT NULL, pos INTEGER NOT NULL, PRIMARY KEY (item_id, text));
CREATE TABLE IF NOT EXISTS item_history(id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id), seq INTEGER NOT NULL REFERENCES changes(seq), at TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('"'note','alert'"')), by TEXT NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS item_changelog(id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id), seq INTEGER NOT NULL REFERENCES changes(seq), at TEXT NOT NULL, changes TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS item_workers(item_id INTEGER NOT NULL REFERENCES items(id), worker TEXT NOT NULL, from_seq INTEGER NOT NULL REFERENCES changes(seq), to_seq INTEGER REFERENCES changes(seq), PRIMARY KEY (item_id, worker, from_seq));
CREATE TABLE IF NOT EXISTS router_state(one INTEGER PRIMARY KEY CHECK (one = 1), seq INTEGER NOT NULL REFERENCES changes(seq), run TEXT NOT NULL, n INTEGER NOT NULL, "values" TEXT NOT NULL, alerts TEXT NOT NULL, sync_since TEXT);
CREATE INDEX IF NOT EXISTS changes_code ON changes(code);
CREATE INDEX IF NOT EXISTS changes_run ON changes(run);
CREATE INDEX IF NOT EXISTS items_parent ON items(parent_id);
CREATE INDEX IF NOT EXISTS items_removed ON items(removed_at);
CREATE INDEX IF NOT EXISTS items_updated ON items(updated_seq);
CREATE INDEX IF NOT EXISTS item_history_item ON item_history(item_id);
CREATE INDEX IF NOT EXISTS item_history_kind_seq ON item_history(kind, seq);
CREATE INDEX IF NOT EXISTS item_changelog_item ON item_changelog(item_id);
CREATE INDEX IF NOT EXISTS item_workers_worker ON item_workers(worker);
'
err=$(printf '%s\n' "BEGIN IMMEDIATE;$ddl$body_sql" "COMMIT;" | sq "$DB" 2>&1) || fail "cannot write $DB: $err"
echo "OK run=$run n=$n"
