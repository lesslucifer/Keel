#!/usr/bin/env python3
"""The router's approval code (E-SANDTRIM.W1): sign, verify, and the never list.

The router approves one of a worker's commands with a code the worker's sandbox
wrapper checks before it runs anything outside Claude Code's sandbox:

    newkey <path>          make a new 0400 key file of 32 random bytes (64 hex); exit 2 if it exists
    sign <keyfile>         stdin: the message bytes; stdout: its 64-hex HMAC-SHA256, no newline
    verify <keyfile> <mac> exit 0 when the MAC verifies, else 1
    never                  stdin: a command; exit 1 and print the rule id on the first match
    acl <path>             stdout: one line per ACL entry on <path>, empty when none; exit 2 when ls cannot say.
                           The one implementation of the fail-closed ACL rule: router-worker.sh's settings check
                           and router-except.sh's meta check call it, so the three can never drift apart.

The key never reaches argv or env: only its path is passed. Before every sign
and verify the key's directory must be a real directory owned by this user with
mode 0700, and the key a regular file owned by this user, mode 0400 or 0600, of
64 hex characters; anything else dies and the owner fixes it. Losing the key
only voids codes.

The never list is best effort: the box is the bound. A rule is a regular
expression tested against the command lowercased with every run of whitespace
made one space.
"""

import errno
import hashlib
import hmac
import os
import re
import stat
import subprocess
import sys

# (rule id, regex), tested in this order.
NEVER = [
    ("keel-mr", r"\bkeel\s+(mr|init|hooks)\b"),
    ("push", r"\bgit\b.*\bpush\b"),
    ("git-config-wide", r"\bgit\b.*\bconfig\b.*--(global|system)\b"),
    ("hookspath", r"core\.hookspath"),
    ("stash", r"\bgit\s+stash\b"),
    ("notes-write", r"\bgit\s+notes\s+(add|append|copy|edit|merge|remove|prune)\b"),
    ("branch-change", r"\bgit\s+(switch|rebase)\b|\bgit\s+checkout\s+(?!--\s)"),
    ("worktree", r"\bgit\s+worktree\b"),
    ("claude", r"(^|[\s;&|(])(\S*/)?claude(\s|$)"),
    ("router-scripts", r"router-(worker|app|except|inbox|watch|guard|file-guard|reload|approve|scratch)"),
    ("roster", r"mr-allowed"),
    ("cargo-publish", r"\bcargo\s+(publish|login)\b"),
    ("gh", r"(^|[\s;&|(])gh(\s|$)"),
    ("sudo", r"\bsudo\b"),
    ("secrets",
     r"\.ssh\b|\.claude/channels|\.claude\.json|git-credentials|\.netrc|\.config/gh"
     r"|\.cargo/credentials|\.router/keys|opencode-go\.settings|keychain"),
    ("git-dir", r"\.git/(config|hooks|keel-hooks|info|commondir)"),
]

HEX64 = re.compile(r"^[0-9a-f]{64}$")


def die(why):
    sys.stderr.write("router-approve: %s: the owner fixes it\n" % why)
    sys.exit(2)


def acl_lines(path, why):
    """The ACL entry lines ls prints after the mode (the mode's + mark on other systems); dies, fail closed,
    when ls cannot say. On Darwin the entries are read directly (ls -lde: one mark cannot carry both @ and +);
    elsewhere ls has no -e, so ls -ld is read and its + mark refuses. The one implementation of this rule: the
    `acl` subcommand exposes it, and the key check, router-worker.sh's settings-file check and router-except.sh's
    meta check all call it (epic review round 1, finding 5), so no copy can drift."""
    try:
        args = ["ls", "-lde", path] if sys.platform == "darwin" else ["ls", "-ld", path]
        r = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10)
    except (OSError, subprocess.SubprocessError):
        die(why)
    if r.returncode != 0:
        die(why)
    lines = r.stdout.decode("utf-8", "replace").splitlines()
    if not lines:
        die(why)
    if sys.platform == "darwin":
        return [ln for ln in lines[1:] if re.match(r"^\s+\d+: ", ln)]
    return ["+"] if len(lines[0]) > 10 and lines[0][10] == "+" else []


def read_key(path):
    """The key's bytes, after every file check; dies when the key is unsafe."""
    try:
        d = os.path.dirname(path) or "."
        ds = os.lstat(d)
    except OSError as e:
        if e.errno == errno.ENOENT:
            die("the approval key %s: its directory is missing" % path)
        if e.errno in (errno.EACCES, errno.EPERM):
            die("the approval key %s: its directory cannot be read (a sandbox denies it): the approval line runs outside Claude's sandbox, typed alone" % path)
        die("the approval key %s: its directory cannot be read" % path)
    if stat.S_ISLNK(ds.st_mode) or not stat.S_ISDIR(ds.st_mode):
        die("the approval key %s: its directory is not a real directory" % path)
    if ds.st_uid != os.getuid():
        die("the approval key %s: its directory is not this user's" % path)
    if stat.S_IMODE(ds.st_mode) != 0o700:
        die("the approval key %s: its directory is not 0700" % path)
    why = "the approval key %s: its directory carries an ACL entry (an owner-only 0700 folder, no ACL): chmod -N it" % path
    if acl_lines(d, why):
        die(why)
    try:
        ks = os.lstat(path)
    except OSError as e:
        if e.errno == errno.ENOENT:
            die("the approval key %s: the file is missing" % path)
        if e.errno in (errno.EACCES, errno.EPERM):
            die("the approval key %s: the file cannot be read (a sandbox denies it): the approval line runs outside Claude's sandbox, typed alone" % path)
        die("the approval key %s: the file cannot be read" % path)
    if not stat.S_ISREG(ks.st_mode):
        die("the approval key %s: not a regular file" % path)
    if ks.st_uid != os.getuid():
        die("the approval key %s: not this user's" % path)
    if stat.S_IMODE(ks.st_mode) not in (0o400, 0o600):
        die("the approval key %s: the mode is not 0400 or 0600" % path)
    why = "the approval key %s: it carries an ACL entry (an owner-only file, no ACL): chmod -N it" % path
    if acl_lines(path, why):
        die(why)
    try:
        with open(path, "r", encoding="ascii") as f:
            text = f.read().strip()
    except (OSError, UnicodeDecodeError):
        die("the approval key %s: it cannot be read" % path)
    if not HEX64.match(text):
        die("the approval key %s: not 64 hex characters" % path)
    return bytes.fromhex(text)


def sign(key, data):
    return hmac.new(key, data, hashlib.sha256).hexdigest()


def main(argv):
    cmd = argv[1] if len(argv) > 1 else ""
    if cmd == "newkey":
        if len(argv) != 3:
            die("usage: router-approve.py newkey <path>")
        path = argv[2]
        # a reader of the key never sees a half-written one: write a temp file, then link it into place
        # (the link fails if the path exists, so an existing key is never replaced)
        tmp = "%s.tmp.%d" % (path, os.getpid())
        try:
            fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            try:
                os.write(fd, os.urandom(32).hex().encode("ascii"))
                os.fchmod(fd, 0o400)
            finally:
                os.close(fd)
            os.link(tmp, path)
        except FileExistsError:
            sys.stderr.write("router-approve: %s already exists\n" % path)
            sys.exit(2)
        except OSError as e:
            sys.stderr.write("router-approve: cannot make %s: %s\n" % (path, e))
            sys.exit(2)
        finally:
            try:
                os.unlink(tmp)
            except OSError:
                pass
        return 0
    if cmd == "sign":
        if len(argv) != 3:
            die("usage: router-approve.py sign <keyfile>")
        sys.stdout.write(sign(read_key(argv[2]), sys.stdin.buffer.read()))
        return 0
    if cmd == "verify":
        if len(argv) != 4:
            die("usage: router-approve.py verify <keyfile> <mac>")
        want = sign(read_key(argv[2]), sys.stdin.buffer.read())
        got = argv[3]
        try:
            ok = hmac.compare_digest(want.encode("ascii"), got.encode("ascii"))
        except UnicodeEncodeError:
            ok = False
        return 0 if ok else 1
    if cmd == "never":
        if len(argv) != 2:
            die("usage: router-approve.py never")
        text = sys.stdin.buffer.read().decode("utf-8", "replace").lower()
        text = re.sub(r"\s+", " ", text)
        for rule, pattern in NEVER:
            if re.search(pattern, text):
                sys.stdout.write(rule)
                return 1
        return 0
    if cmd == "acl":
        if len(argv) != 3:
            die("usage: router-approve.py acl <path>")
        lines = acl_lines(argv[2], "the ACL of %s cannot be read" % argv[2])
        for line in lines:
            sys.stdout.write(line + "\n")
        return 0
    die("usage: router-approve.py newkey <path> | sign <keyfile> | verify <keyfile> <mac> | never | acl <path>")


if __name__ == "__main__":
    sys.exit(main(sys.argv))
