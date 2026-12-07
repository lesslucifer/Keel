#!/usr/bin/env python3
"""The ACL check the launcher's settings checks share (E-SANDBOXCLEAN.W2, E-RUNFIX.W1).

    acl <path>             stdout: one line per ACL entry on <path>, empty when none; exit 2 when ls cannot say.

The one implementation of the fail-closed ACL rule: router-worker.sh's settings-file check and its key check
call it, so the two can never drift apart.
"""

import re
import subprocess
import sys


def die(why):
    sys.stderr.write("router-acl: %s: the owner fixes it\n" % why)
    sys.exit(2)


def acl_lines(path, why):
    """The ACL entry lines ls prints after the mode (the mode's + mark on other systems); dies, fail closed,
    when ls cannot say. On Darwin the entries are read directly (ls -lde: one mark cannot carry both @ and +);
    elsewhere ls has no -e, so ls -ld is read and its + mark refuses."""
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


def main(argv):
    cmd = argv[1] if len(argv) > 1 else ""
    if cmd == "acl":
        if len(argv) != 3:
            die("usage: router-acl.py acl <path>")
        lines = acl_lines(argv[2], "the ACL of %s cannot be read" % argv[2])
        for line in lines:
            sys.stdout.write(line + "\n")
        return 0
    die("usage: router-acl.py acl <path>")


if __name__ == "__main__":
    sys.exit(main(sys.argv))
