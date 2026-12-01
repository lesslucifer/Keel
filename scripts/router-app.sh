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
# item/v1 (docs/app-contract.html): reads the draft as raw text (at most 8,193 bytes reach it) and
# prints the item as one compact line, or "ERR <why>". $folders is git worktree list's paths.
item_check='
def ok(f): try f catch false;
def whole($re): type == "string" and test("\\A(?:" + $re + ")\\z");
def clean: type == "string" and (test("\\p{Cf}") | not) and (explode | all(.[]; . >= 32 and (. < 127 or . > 159)
  and (. < 8203 or . > 8207) and (. < 8232 or . > 8238) and (. < 8288 or . > 8303) and . != 65279 and . != 65533
  and . != 847 and . != 4447 and . != 4448 and . != 12644 and . != 65440
  and (. < 65024 or . > 65039) and (. < 917760 or . > 917999)));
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
