"""Check moving west revisions before reusing an author firmware build."""

import re
import subprocess
import sys
from pathlib import Path

import yaml  # installed with west


def current(url, revision, commit):
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        return False
    if re.fullmatch(r"[0-9a-f]{40}", revision):
        return revision == commit

    # An ambiguous branch/tag or an unknown ref must go through west again.
    head = f"refs/heads/{revision}"
    tag = f"refs/tags/{revision}"
    peeled = tag + "^{}"
    result = subprocess.check_output(
        ["git", "ls-remote", "--", url, head, tag, peeled], text=True, timeout=20
    )
    refs = {name: sha for sha, name in (line.split() for line in result.splitlines())}
    if head in refs and tag in refs:
        return False
    return refs.get(head, refs.get(peeled, refs.get(tag))) == commit


def reusable(directory):
    expected = {
        "zmk.elf", "device-name", "author-revision",
        "west-resolved.yml", "west-frozen.yml",
    }
    if {file.name for file in directory.iterdir()} != expected:
        return False
    for name in expected:
        file = directory / name
        if file.is_symlink() or not file.is_file() or not 0 < file.stat().st_size <= 67108864:
            return False

    def projects(filename):
        data = yaml.safe_load((directory / filename).read_text())
        return {(p["name"], p["url"]): p["revision"] for p in data["manifest"]["projects"]}

    resolved = projects("west-resolved.yml")
    frozen = projects("west-frozen.yml")
    if not resolved or resolved.keys() != frozen.keys():
        return False
    for key, revision in resolved.items():
        name, url = key
        if not current(url, revision, frozen[key]):
            print(f"Rebuilding: {name} at {revision} no longer matches {frozen[key]}")
            return False
    return True


if __name__ == "__main__":
    try:
        sys.exit(0 if reusable(Path(sys.argv[1])) else 1)
    except (OSError, subprocess.SubprocessError, yaml.YAMLError, KeyError, TypeError, ValueError) as error:
        sys.exit(f"Could not verify cached firmware: {error}")
