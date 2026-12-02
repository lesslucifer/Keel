#!/bin/sh
# The router's update log (E-APPLIST.W1, K14): the one writer of <main checkout>/.router/app/
# log.jsonl and state.json, the two files the local app reads (docs/local-app.html "Two sources").
#   start <router-name>                    wipe both files and begin a new run
#   stage <wu-id> <stage-word> [<tip>]     the router's shape of set wu/<wu-id>/stage
#   set <key> <json>                       one key's value (any JSON but null, at most 512 bytes)
#   del <key>                              remove one key (an absent key still writes its line)
#   alert <json object>                    headline, lines, optional wu and link; the state keeps 20
#   item put <id>                          publish the draft .router/app/items/<id>.json once it passes
#                                          item/v1 (E-APPLIVE.W1, docs/app-contract.html)
#   item del <id>                          take an item down (refused while another names it as parent)
#                                          (item put refuses the id "message", kept for the owner's
#                                          messages, and a choice holding "Owner (app):": E-APPTALK.W2)
#   sync begin | sync end                  mark the store as catching up, or clear the mark
#   inbox wait                             a router started outside the app (E-APPTALK.W3, DEC-90): wait for
#                                          the owner's lines the app writes into <app folder>/router/<key>/inbox/
#                                          and print each one that passes the check (below)
# The router runs start, stage, del, item and sync in plain words (the router guard admits exactly
# those shapes); set and alert carry free JSON, so only programs with a fixed argv run them (the
# watchdog, the sender), as the inbox's post.
#
# Items (E-APPLIVE.W1): the router writes a draft with its Write tool and runs item put. The draft
# is opened once: the path must be a regular file, no symlink on the way, and the open file must be
# that same file (inode) with one link; its at most 8,192 bytes are read through that one descriptor
# and checked against item/v1: every key known, every string bounded and free of control characters,
# of every format character (Unicode category Cf: bidi marks, zero-width, soft hyphen, tag characters)
# and of the blank fillers and variation selectors that draw as nothing, links to a doc at a tip, a branch's diff or an http(s) address, actions at
# three levels (predefined: one of eight kinds and its values; normal and needs-review: a line, a
# folder that git worktree list names, and why). The checked copy, not the draft, goes into the
# state's items as {n, at, item}; the app reads only that. A parent must already be an item, never
# making a cycle or a fourth level; the store holds at most 100. start keeps the items (each at n 1)
# and marks the store as catching up (sync {since}); the router clears the mark with sync end once
# it has reviewed every item, and sync begin sets it again. Every other verb keeps both.
# The router runs in the main checkout, so the guard's Write path <cwd>/.router/app/items/<id>.json is
# the folder this script reads (it finds the main checkout from git, from any worktree). The settings'
# allow lines for item put|del and sync begin|end apply to every session; a worker cannot use them,
# because its sandbox does not let it write the main checkout's .router/app.
#
# Each change is one numbered JSON line, keys in the contract's order: run, n, at, op, then key
# (set, del), id (item, item-del), then value (set, alert, sync). state.json is every value as it stands, the alerts kept,
# and the number of the last line folded in. Order: the words are checked and the change built
# with no lock and nothing written (a refusal exits 2); then, under one lock, n is read from the
# state, the new state is renamed into place, the line is appended to the log (past 2,000 lines a
# file holding only that line is renamed over the log), and the lock is released. The state goes
# first, so a reader that meets line n and reads the state finds n in it; a writer killed between
# the two leaves a gap the app reads the state for, never a repeated number.
#
# The lock is mkdir of .router/app/.lock, holding a directory named for the holder's pid; it is
# released by a trap on exit. A writer waits up to 5 s, then exits 1 naming it; a stale lock is
# never broken here (two breakers can each remove the other's live lock): the owner removes it.
# .router, .router/app and both files must not be symlinks (refused, exit 2): the script writes
# only inside the main checkout's .router/app. No environment override of the place, and no rm:
# a file is only ever replaced by a rename (the lock, a directory, is released with rmdir).
# Exits: 0 OK run=<run> n=<n>; 2 refused, nothing written; 1 lock or file error.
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
# "Owner (app): message m<1-9 digits>: <text>" or "Owner (app): <item> <action>: <answer>" for an answer action in
# the store, its answer one of the choices or, when typed, a text (1-1,000 visible characters). A good file is
# moved to read/ (the move is the ack: a wait that loses it prints nothing) and its line printed; any other is
# moved to refused/ with a .why beside it, and "REFUSED <name>: <why>" printed, never its content. After a poll
# that took a file it exits 0; at its cap it prints "TIMEOUT kind=app-inbox waited=<m>m" and exits 1. A line it
# printed is the owner's word (keel-router "A router outside the app"); nothing else it prints is.
set -eu
for v in $(env | sed -n 's/^\(GIT_[A-Za-z0-9_]*\)=.*/\1/p'); do unset "$v"; done
export LC_ALL=C
umask 077
HERE=$(cd "$(dirname "$0")" && pwd -P)
nl='
'
die() { echo "router-app: $*" >&2; exit 2; }
fail() { echo "router-app: $*" >&2; exit 1; }
command -v jq >/dev/null 2>&1 || fail "jq is not on PATH"

# The words, checked by jq alone (no shell pattern reads a newline as an end): prints the change
# as one compact JSON object {op, key?, value?}, or "ERR <why>".
check='
def wu: "E-[A-Z0-9]{1,16}\\.W[0-9]{1,3}";
def id: "[a-z0-9][a-z0-9-]{0,40}";
def whole($re): type == "string" and test("\\A(?:" + $re + ")\\z");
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
    if $n != 3 or (($a[1] == "put" or $a[1] == "del") | not) then "ERR item put|del <id>"
    elif ($a[2] | whole(id) | not) then "ERR the item id must be [a-z0-9][a-z0-9-]{0,40}"
    elif $a[1] == "put" and $a[2] == "message" then "ERR the item id message is kept for the owner'"'"'s messages"
    elif $a[1] == "put" then {op: "item", id: $a[2]}
    else {op: "item-del", id: $a[2]} end
  elif $verb == "sync" then
    if $n == 2 and ($a[1] | whole("begin|end")) then {op: "sync", value: $a[1]}
    else "ERR sync begin|end" end
  else "ERR the verb must be start|stage|set|del|alert|item|sync" end
| if type == "string" then . else tojson end
'
# The one text rule (visible characters only): item/v1's strings and the inbox's lines (E-APPTALK.W3) share it,
# and the app's reader (shared/live.ts clean) is its twin, which the drift tests keep equal.
texts='
def whole($re): type == "string" and test("\\A(?:" + $re + ")\\z");
def clean: type == "string" and (test("\\p{Cf}") | not) and (explode | all(.[]; . >= 32 and (. < 127 or . > 159)
  and (. < 8203 or . > 8207) and (. < 8232 or . > 8238) and (. < 8288 or . > 8303) and . != 65279 and . != 65533
  and . != 847 and . != 4447 and . != 4448 and . != 12644 and . != 65440
  and (. < 65024 or . > 65039) and (. < 917760 or . > 917999)));
'
# item/v1 (docs/app-contract.html): reads the draft as raw text (at most 8,193 bytes reach it) and
# prints the item as one compact line, or "ERR <why>". $folders is git worktree list's paths.
item_check=$texts'
def ok(f): try f catch false;
def str($lo; $hi): clean and length >= $lo and length <= $hi;
def only($ks): type == "object" and ((keys - $ks) | length) == 0;
def needs($ks): . as $o | all($ks[]; . as $k | $o | has($k));
def list($hi; f): type == "array" and length <= $hi and all(.[]; ok(f));
def distinct: (unique | length) == length;
def item_id: "[a-z0-9][a-z0-9-]{0,40}";
def tone: type == "string" and IN("neutral", "info", "good", "warn", "bad");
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
def kinds: ["sign-off", "merge", "rule-commit", "push", "open", "answer", "terminal", "attach"];
def takes: {"sign-off": "branch (wu/E-<CODE>/<slug> or epic/E-<CODE>) and tip (40 hex)",
  merge: "branch (a work unit, task or epic) and tip (40 hex)", "rule-commit": "branch (a work unit, task or epic)",
  push: "nothing", open: "link (a doc, diff or web link without label)",
  answer: "prompt (1-200), choices (0-4 distinct of 1-24) and typed (true|false), with a choice or typed true",
  terminal: "folder (the main checkout or one of its worktrees)", attach: "worker ([a-z0-9][a-z0-9-]{0,40})"};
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
  elif ok(only(["id", "label", "level", "line", "folder", "why"]) and needs(["line", "folder", "why"])) | not then
    "action \($i): a \(.level) action is {id, label, level, line, folder, why}"
  elif ok(.line | str(1; 1000)) | not then "action \($i): line must be 1-1000 visible characters"
  elif ok(.folder | IN($folders[])) | not then "action \($i): folder must be the main checkout or one of its worktrees (git worktree list)"
  elif ok(.why | str(1; 400)) | not then "action \($i): why must be 1-400 visible characters"
  else null end;
def fields: ["schema", "id", "parent", "title", "status", "badges", "tags", "text", "links", "actions", "needs-you", "alert"];
def required: fields - ["parent", "alert"];
def problem($id; $folders):
  (try ([.actions | to_entries[] | .key as $i | .value | action($i; $folders) | select(. != null)][0]) catch null) as $ap
  | if (type == "object" | not) then "the draft is not one JSON object"
  elif (keys - fields | length) > 0 then "unknown key: \(keys - fields | join(", "))"
  elif (needs(required) | not) then "missing: \(required - keys | join(", "))"
  elif .schema != "item/v1" then "schema must be \"item/v1\""
  elif .id != $id then "id must be \($id), the file name"
  elif has("parent") and (ok(.parent | whole(item_id)) and .parent != $id | not) then "parent must be another item id"
  elif ok(.title | str(1; 120)) | not then "title must be 1-120 visible characters"
  elif ok(.status | only(["word", "tone"]) and needs(["word", "tone"]) and (.word | str(1; 24)) and (.tone | tone)) | not then
    "status must be {word: 1-24 visible characters, tone: neutral|info|good|warn|bad}"
  elif ok(.badges | list(6; only(["text", "tone"]) and needs(["text", "tone"]) and (.text | str(1; 24)) and (.tone | tone))) | not then
    "badges must be 0-6 of {text: 1-24 visible characters, tone}"
  elif ok(.tags | list(8; whole("[a-z0-9][a-z0-9-]{0,23}")) and distinct) | not then "tags must be 0-8 distinct [a-z0-9][a-z0-9-]{0,23}"
  elif ok(.text | list(20; str(1; 400))) | not then "text must be 0-20 lines of 1-400 visible characters"
  elif ok(.links | list(8; link)) | not then "links must be 0-8 of {label, kind: doc, path, tip} | {label, kind: diff, branch} | {label, kind: web, url}"
  elif ok(.actions | type == "array" and length <= 6) | not then "actions must be a list of at most 6"
  elif ok(.actions | map(.id) | distinct) | not then "action ids must be distinct"
  elif $ap != null then $ap
  elif ok(.["needs-you"] | type == "boolean") | not then "needs-you must be true or false"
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
# The owner's inbox (E-APPTALK.W3, DEC-90): the one way the app reaches a router started outside it.
inbox_line='
def blank: explode | all(.[]; . == 32 or . == 160 or . == 5760 or (. >= 8192 and . <= 8202) or . == 8239 or . == 8287 or . == 12288);
def said: clean and (blank | not) and length >= 1 and length <= 1000;
def answer_of($items; $item; $action):
  [($items[$item] // {}) | objects | .item | objects | .actions | arrays | .[]
   | objects | select(.id == $action and .level == "predefined" and .kind == "answer")][0];
(($store[0] // {}) | if type == "object" and (.items | type) == "object" then .items else {} end) as $items
| if (endswith("\n") | not) then "ERR it does not end with a newline"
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
inbox_name_ok() { expr "$1" : '[0-9]\{13\}-[am]-[0-9a-f]\{8\}\.line$' >/dev/null; }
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
  inbox_name_ok "$name" || { inbox_refuse "$f" "$name" "its name is not <ms>-<a|m>-<8 hex>.line"; return; }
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
  out=$(head -c 8193 <&4 | jq -R -s -r --arg kind "$kind" --slurpfile store "$inbox_store" "$texts$inbox_line") || out="ERR it could not be read"
  # The open file itself, after the read: still the one checked, of one link, 0600 and the user's.
  inbox_st /dev/fd/4 -L
  exec 4<&-
  [ "$st_ino" = "$ino" ] || { inbox_refuse "$f" "$name" "it changed while it was read"; return; }
  [ "$st_uid" = "$inbox_uid" ] || { inbox_refuse "$f" "$name" "it is not yours"; return; }
  [ "$st_mode" = 600 ] || { inbox_refuse "$f" "$name" "it is not 0600"; return; }
  [ "$st_links" = 1 ] || { inbox_refuse "$f" "$name" "it has more than one link"; return; }
  case "$out" in
    "OK Owner (app): "*) ;;
    ERR\ *) inbox_refuse "$f" "$name" "${out#ERR }"; return ;;
    *) inbox_refuse "$f" "$name" "it could not be read"; return ;;
  esac
  case "$out" in *"$nl"*) inbox_refuse "$f" "$name" "it holds more than one line"; return ;; esac
  # The move is the ack: a wait that loses it to another prints nothing.
  [ ! -e "$INBOX/read/$name" ] && [ ! -L "$INBOX/read/$name" ] || { inbox_refuse "$f" "$name" "a file of that name was already read"; return; }
  mv "$f" "$INBOX/read/$name" 2>/dev/null || return 0
  inbox_st "$INBOX/read/$name"
  if [ "$st_ino" != "$ino" ]; then inbox_refuse "$INBOX/read/$name" "$name" "it changed while it was read"; return; fi
  printf '%s\n' "${out#OK }"
  taken=$((taken + 1))
}
# The store as it stands at this poll, read once and only when a file reaches the line check (review round 1,
# I3: an empty inbox reads no store); one that does not read holds no item, so no answer passes.
inbox_store_now() {
  [ -z "$inbox_store" ] || return 0
  inbox_store=/dev/null
  if [ -f "$STATE_FILE" ] && [ ! -L "$STATE_FILE" ] && jq -e 'type == "object"' "$STATE_FILE" >/dev/null 2>&1; then
    inbox_store=$STATE_FILE
  fi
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
  common=$(git -C "$HERE" rev-parse --path-format=absolute --git-common-dir) || fail "not inside a git checkout: $HERE"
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
  STATE_FILE=$root/.router/app/state.json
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
  '{run: ("x" * 59), n: 999999999999, at: ("x" * 25)} + ($c | del(.name)) | tojson | utf8bytelength') \
  || fail "jq could not measure the line"
[ "$bytes" -le 1024 ] || die "the line would be $bytes bytes; the cap is 1024"

common=$(git -C "$HERE" rev-parse --path-format=absolute --git-common-dir) \
  || fail "not inside a git checkout: $HERE"
ROOT=$(dirname "$common")
APP=$ROOT/.router/app
LOG=$APP/log.jsonl
STATE=$APP/state.json
LOCK=$APP/.lock

no_links() {
  for p in "$ROOT/.router" "$APP" "$LOG" "$STATE"; do
    [ ! -L "$p" ] || die "$p is a symlink; refused"
  done
  [ -d "$APP" ] || fail "$APP is not a directory"
  for p in "$LOG" "$STATE"; do
    [ ! -e "$p" ] || [ -f "$p" ] || fail "$p is not a regular file"
  done
}
for p in "$ROOT/.router" "$APP"; do
  [ ! -L "$p" ] || die "$p is a symlink; refused"
done
mkdir -p "$APP" || fail "cannot create $APP"
no_links

# item put: the draft, checked with no lock and nothing written. head bounds what jq reads, whatever
# the file grows to after the size check; the checked line, not the file, is what the state keeps.
item=null
case "$change" in
  '{"op":"item",'*)
    id=$(printf '%s' "$change" | jq -r .id) || fail "jq could not read the id"
    ITEMS=$APP/items
    DRAFT=$ITEMS/$id.json
    [ ! -L "$ITEMS" ] || die "$ITEMS is a symlink; refused"
    [ ! -L "$DRAFT" ] || die "$DRAFT is a symlink; refused"
    [ -e "$DRAFT" ] || die "no draft at $DRAFT"
    [ -f "$DRAFT" ] || die "$DRAFT is not a regular file"
    exec 3< "$DRAFT" || die "cannot open $DRAFT"
    # the open file must be the checked path (GNU stat first; BSD stat refuses -c)
    path_ino=$(stat -c %i "$DRAFT" 2>/dev/null || stat -f %i "$DRAFT") || fail "cannot stat $DRAFT"
    fd=$(stat -L -c '%i %h %s' /dev/fd/3 2>/dev/null || stat -L -f '%i %l %z' /dev/fd/3) || fail "cannot stat the open draft"
    [ ! -L "$DRAFT" ] && [ "${fd%% *}" = "$path_ino" ] || die "$DRAFT changed while it was opened; refused"
    rest=${fd#* }
    [ "${rest%% *}" = 1 ] || die "$DRAFT has more than one link; refused"
    size=${rest#* }
    [ "$size" -le 8192 ] || die "the draft is $size bytes; the cap is 8192"
    folders=$(git -C "$ROOT" worktree list --porcelain | jq -R -s -c '[split("\n")[] | select(startswith("worktree ")) | .[9:]]') \
      || fail "cannot list the worktrees of $ROOT"
    item=$(head -c 8193 <&3 | jq -R -s -r --arg id "$id" --argjson folders "$folders" "$item_check") \
      || fail "jq could not check $DRAFT"
    exec 3<&-
    case "$item" in
      ERR\ *) die "${item#ERR }" ;;
      "{"*) ;;
      *) fail "jq printed no item" ;;
    esac
    case "$item" in *"$nl"*) fail "jq printed more than one line" ;; esac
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

at=$(date +%Y-%m-%dT%H:%M:%S%z | sed 's/\(..\)$/:\1/')
# A temp file is made only once nothing can refuse the change; one a failed write leaves is a
# dotfile the app never reads (no rm here).

case "$change" in
  '{"op":"start",'*)
    name=$(printf '%s' "$change" | jq -r .name) || fail "jq could not read the name"
    run=$name.$(date +%Y%m%d-%H%M%S).$$
    n=1
    new_state=$(mktemp "$APP/.state.XXXXXX") || fail "cannot create a file in $APP"
    new_log=$(mktemp "$APP/.log.XXXXXX") || fail "cannot create a file in $APP"
    # the items stay, each at the start's line; a state that does not read keeps none
    items='{}'
    if [ -f "$STATE" ]; then
      items=$(jq -c 'if type == "object" and (.items | type) == "object" then .items else {} end' "$STATE" 2>/dev/null) || items='{}'
    fi
    jq -nc --arg run "$run" --arg at "$at" --argjson items "$items" \
      '{run: $run, n: 1, at: $at, values: {}, alerts: [], items: ($items | map_values(.n = 1 | .at = $at)), sync: {since: $at}}' > "$new_state" \
      || fail "cannot write $new_state"
    jq -nc --arg run "$run" --arg at "$at" '{run: $run, n: 1, at: $at, op: "start"}' > "$new_log" \
      || fail "cannot write $new_log"
    mv -f "$new_state" "$STATE" || fail "cannot place $STATE"
    mv -f "$new_log" "$LOG" || fail "cannot place $LOG"
    ;;
  *)
    [ -f "$STATE" ] || die "no run; start first"
    out=$(jq -r --argjson c "$change" --arg at "$at" --argjson item "$item" '
      def depth($id): if $id == null then 0 else 1 + depth(.items[$id].item.parent) end;
      def height($id): [.items | to_entries[] | select(.value.item.parent == $id) | .key] as $kids
        | if ($kids | length) == 0 then 0 else 1 + ([$kids[] as $k | height($k)] | max) end;
      def chain($id): if $id == null then [] else [$id] + chain(.items[$id].item.parent) end;
      if type == "object" and (.run | type) == "string" and (.n | type) == "number"
        and (.values | type) == "object" and (.alerts | type) == "array"
        and ((.items // {}) | type) == "object" and ((.sync // {}) | type) == "object"
      then (.n + 1) as $n
        | (.items // {}) as $items
        | if $c.op == "item" and $item.parent != null and ($items | has($item.parent) | not) then "ERR no item \($item.parent) to be the parent; put it first"
          elif $c.op == "item" and $item.parent != null and ({items: $items} | chain($item.parent) | index([$c.id])) != null then "ERR parent \($item.parent) would make a cycle"
          elif $c.op == "item" and ({items: $items} | depth($item.parent)) + 1 + ({items: $items} | height($c.id)) > 3 then "ERR an item tree is at most three levels deep"
          elif $c.op == "item" and ($items | has($c.id) | not) and ($items | length) >= 100 then "ERR the store holds 100 items; del one first"
          elif $c.op == "item-del" and ([$items[] | select(.item.parent == $c.id)] | length) > 0 then "ERR \($c.id) is the parent of \([$items | to_entries[] | select(.value.item.parent == $c.id) | .key] | join(", ")); del them first"
          else
            ({run, n: $n, at: $at} + $c) as $line
            | ($line | tojson),
              ({run, n: $n, at: $at,
                values: (if $c.op == "set" then .values + {($c.key): $c.value}
                         elif $c.op == "del" then .values | del(.[$c.key])
                         else .values end),
                alerts: (if $c.op == "alert" then (.alerts + [{n: $n, at: $at} + $c.value]) | .[-20:]
                         else .alerts end),
                items: (if $c.op == "item" then $items + {($c.id): {n: $n, at: $at, item: $item}}
                        elif $c.op == "item-del" then $items | del(.[$c.id])
                        else $items end)}
               + (if $c.op == "sync" then (if $c.value == "begin" then {sync: {since: $at}} else {} end)
                  elif has("sync") then {sync} else {} end) | tojson),
              "\(.run) \($n)"
          end
      else error("not a state") end' "$STATE") || fail "cannot read $STATE (start again to begin a new run)"
    case "$out" in ERR\ *) die "${out#ERR }" ;; esac
    line=${out%%"$nl"*}
    rest=${out#*"$nl"}
    state=${rest%%"$nl"*}
    tail=${rest#*"$nl"}
    run=${tail% *}
    n=${tail##* }
    new_state=$(mktemp "$APP/.state.XXXXXX") || fail "cannot create a file in $APP"
    printf '%s\n' "$state" > "$new_state" || fail "cannot write $new_state"
    lines=0
    [ ! -f "$LOG" ] || lines=$(wc -l < "$LOG" | tr -d ' ')
    mv -f "$new_state" "$STATE" || fail "cannot place $STATE"
    if [ "$lines" -ge 2000 ]; then
      new_log=$(mktemp "$APP/.log.XXXXXX") || fail "cannot create a file in $APP"
      printf '%s\n' "$line" > "$new_log" || fail "cannot write $new_log"
      mv -f "$new_log" "$LOG" || fail "cannot place $LOG"
    else
      printf '%s\n' "$line" >> "$LOG" || fail "cannot append to $LOG"
    fi
    ;;
esac
echo "OK run=$run n=$n"
