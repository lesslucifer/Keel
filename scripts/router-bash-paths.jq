# Path extraction for the worker file guard's Bash check (E-SANDBOXCLEAN.W1, DEC-37, DEC-104).
# Run by scripts/router-file-guard.sh as   jq -c -f router-bash-paths.jq   on one object:
#   {command, cwd, home, gitdir, protected: [{path, why}]}
# and prints {deny: <reason or null>, paths: [<the absolute, lowercased path each word of the command names>]}.
# The command is text, not a shell run: the words are read after the quotes and backslashes are dropped, `~`
# and $HOME / ${HOME} are opened to `home`, the simple NAME=value assignments of the same text are opened into
# $NAME / ${NAME} (twice, so one assignment may name another), a `cd <dir>` / `pushd <dir>` moves the directory
# the later relative words are taken against, and every word is made absolute against it and folded lexically
# (. and ..; /private/var, /private/tmp and /private/etc fold to /var, /tmp and /etc, macOS's two spellings of one
# place; no other symlink is followed: the guard cannot see the shell's own state). A word is a hit when it is, or
# lies under, a protected path (compared lowercased: APFS is usually case-insensitive), or when its glob
# characters (* ? [) could match one. E-SANDBOXCLEAN.W2: a `cd`/`pushd` target is matched as a pattern too, and a
# later word is matched when its absolute path holds a glob character, so `cd ~/.s*; cat id_ed25519` is a hit. A glob
# word is made absolute and folded like a plain one before it is matched (epic review round 1: `../*/.router` from
# beside a checkout is a hit); a component that can be `..` (`.?`, `.*`, `.[.]`, `[.][.]`, which bash and sh expand to
# it) is matched both as the parent step and as a name. A `..` after a wildcard folds lexically, the wildcard with it:
# `a*/../.router` is judged as the cwd's `.router` and denied even where no match exists (over-deny only; DEC-104).
# gitdir, when given, adds the shared git dir's own files and every
# worktree admin dir's commondir, gitdir and config.worktree. Known limits (decision DEC-104): a path the
# command builds at run time ($(...), a variable set elsewhere, brace expansion, an escaped or encoded name),
# a word that only contains a protected directory (grep -r over $HOME), and a `cd` the text does not show. One
# form is caught on purpose: a command substitution that asks git for the git dir.
def fold: if test("^/private/(var|tmp|etc)(/|$)") then .[8:] else . end;
def norm($cwd):
  (if startswith("/") then . else ($cwd + "/" + .) end)
  | split("/")
  | reduce .[] as $c ([]; if $c == "" or $c == "." then . elif $c == ".." then .[:-1] else . + [$c] end)
  | "/" + join("/")
  | ascii_downcase
  | fold;
def under($p; $d): $p == $d or ($p | startswith($d + "/"));
def assigns:
  [scan("(?:^|[\\s;&|(])([A-Za-z_][A-Za-z0-9_]*)=([^\\s;&|()<>]*)") | {(.[0]): .[1]}] | add // {};
def subst($m):
  reduce ($m | keys[]) as $k (.; gsub("\\$\\{" + $k + "\\}|\\$" + $k + "(?![A-Za-z0-9_])"; $m[$k]));
def esc: gsub("(?<c>[.+^$(){}|\\[\\]*?\\\\])"; "\\" + .c);
def comp_re:
  "^" + ([ match("\\[[!^]?\\]?(?:\\[:[a-z]+:\\]|[^\\]])*\\]|[*?]|(?s:.)"; "g").string
         | if . == "*" then "[^/]*" elif . == "?" then "[^/]"
           elif length > 1 and startswith("[") then (if startswith("[!") then "[^" + .[2:] else . end)
           else esc end ]
        | join("")) + "$";
# A component a shell can expand to `..`: its name language (comp_re) holds it. Only a component with a literal dot is
# read so, because a shell's `*` matches no dotfile (the guard still compares `*` as if it did; DEC-104's known limit).
def can_dotdot: . as $c | ($c | test("\\.")) and (try (".." | test($c | comp_re)) catch false);
# Every folding a glob word's absolute path can take: `.` and `..` fold as norm does, and a component that can be `..`
# branches into the parent step and into itself as a name. The parent-only fold comes first, so the cap keeps it.
def fold_cands:
  (split("/") | map(select(. != ""))) as $cs
  | reduce $cs[] as $c ( [[]];
      [ .[] as $p
        | if $c == "." then $p
          elif $c == ".." then $p[:-1]
          elif ($c | can_dotdot) then $p[:-1], ($p + [$c])
          else $p + [$c] end ]
      | if length > 128 then .[:128] else . end )
  | unique
  | map("/" + join("/"));
def glob_hits($tok; $p):
  ($tok | split("/") | map(select(. != ""))) as $t
  | ($p | split("/") | map(select(. != ""))) as $q
  | ($t | length) >= ($q | length)
    and ([range(0; $q | length) | . as $i | (try ($q[$i] | test($t[$i] | comp_re)) catch false)] | all);
. as $in
| ($in.home) as $h
| ($h | split("/") | last | esc) as $user
| ($in.command | gsub("[\"'\\\\]"; "")) as $text
| ($text
   | gsub("(?<![^\\s;&|(<>=:])~(?=/|[\\s;&|)<>:]|$)"; $h)
   | gsub("(?<![^\\s;&|(<>=:])~" + $user + "(?=/|[\\s;&|)<>:]|$)"; $h; "i")
   | gsub("\\$\\{HOME\\}|\\$HOME(?![A-Za-z0-9_])"; $h)) as $e0
| if ($e0 | length) > 16384 then
    {paths: [], deny: "the command is over 16 KB once ~ and $HOME are opened: too long to read for a protected path; put the script in a file and run that"}
  else
($e0
   | gsub("(?<![^\\s;&|(])(?<k>cd|pushd)(?<o>(?:[ \\t]+-[A-Za-z-]*)*)[ \\t]*(?=[;&|)\\n\\r]|$)"; "\(.k)\(.o) " + $h)
   | subst(assigns) | subst(assigns)) as $open
| ($in.gitdir // "" | if . == "" then "" else norm("/") end) as $g
| ([$in.protected[] | {path: (.path | norm("/")), why}]
   + (if $g == "" then [] else
        [ ($g + "/config"), ($g + "/hooks"), ($g + "/keel-hooks"), ($g + "/info"), ($g + "/commondir"), ($g + "/config.worktree") ]
        | map({path: ., why: "the shared git dir: its config, hooks and keel-hooks run with the owner's git, so a worker never writes them"})
      end)) as $prot
| ($open | gsub("\\[:(?<n>[a-z]+):\\]"; "[\u0001\(.n)\u0001]")
        | split("[\\s;&|()<>=:`{}]+"; null)
        | map(select(. != "") | gsub("\u0001"; ":"))) as $words
| (reduce $words[] as $w ({cwd: ($in.cwd | norm("/")), cd: false, out: [], glob: []};
    . as $s
    | if $s.cd then
        (if ($w == "--" or ($w | test("^-[PLe@]+$"))) then .
         else (if $w == "-" then ($h | norm("/")) else ($w | norm($s.cwd)) end) as $d | .cd = false | .cwd = $d | .out += [$d] | .glob += [{w: $d, cwd: $s.cwd}] end)
      elif ($w == "cd" or $w == "pushd") then .cd = true
      else .out += [($w | norm($s.cwd))] | .glob += [{w: $w, cwd: $s.cwd}]
      end)) as $st
| ($st.out | unique) as $paths
| ($g | esc) as $ge
| ([ $paths[] as $p | $prot[] | select(under($p; .path)) | {w: $p, why: .why} ] | first) as $hit0
| ([ $paths[] as $p | select($g != "" and ($p | test("^" + $ge + "/worktrees/[^/]+/(commondir|gitdir|config\\.worktree)(/|$)")))
     | {w: $p, why: "the shared git dir's worktree link files (commondir, gitdir, config.worktree): git follows them, so a worker never writes them"} ] | first) as $hit1
| ($hit0 // $hit1) as $hit
| ([ $st.glob[] | . as $g1 | (.w | if startswith("/") then . else ($g1.cwd + "/" + .) end) as $abs
     | select($abs | test("[*?\\[]"))
     | ($abs | fold_cands | map(norm("/"))) as $toks
     | $prot[] as $pr | select(any($toks[] as $t | glob_hits($t; $pr.path))) | {w: $g1.w, why: $pr.why} ] | first) as $ghit
| ($in.command | test("(\\$\\(|`)[^)`]*--(absolute-)?git(-common)?-dir")) as $subst
| {paths: $paths,
   deny: (if $hit then "the command names \($hit.w): \($hit.why)"
          elif $ghit then "the command names the pattern \($ghit.w), which can match a protected path: \($ghit.why)"
          elif $subst then "the command builds a git dir path with a command substitution: write the path out; the shared git dir is not a worker's to write"
          else null end)}
  end
