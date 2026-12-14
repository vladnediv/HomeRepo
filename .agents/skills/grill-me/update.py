"""Refresh this skill from Matt Pocock's public skills repository."""

import json
import re
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import Request, urlopen


def download(url):
    request = Request(url, headers={"User-Agent": "HomeRepo-grill-me-updater"})
    with urlopen(request, timeout=20) as response:
        return response.read().decode("utf-8")


def skill_parts(source, name):
    match = re.fullmatch(r"(---\n.*?\n---\n)(\s*\S.*)", source, re.DOTALL)
    if not match or not re.search(rf"^name: {name}$", match[1], re.MULTILINE):
        raise ValueError(f"Upstream did not return the expected {name} skill")
    return match.groups()


def main():
    revision = json.loads(download("https://api.github.com/repos/mattpocock/skills/commits/main"))["sha"]
    if not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("GitHub did not return a valid commit ID")
    upstream = f"https://raw.githubusercontent.com/mattpocock/skills/{revision}/skills/productivity"
    frontmatter, body = skill_parts(download(f"{upstream}/grill-me/SKILL.md"), "grill-me")

    # shortcut: inline the known companion call; update this if upstream adds other dependencies.
    if body.strip() == 'Call the Skill tool with "grilling".':
        _, body = skill_parts(download(f"{upstream}/grilling/SKILL.md"), "grilling")
    elif re.search(r"\bgrilling\b", body) and re.search(r"Skill tool|/grilling", body):
        raise ValueError("Upstream changed how grill-me calls its companion skill")

    content = (frontmatter + "\n" + body.strip() + "\n").encode("utf-8")
    destination = Path(__file__).with_name("SKILL.md")
    if destination.exists() and destination.read_bytes() == content:
        return

    with NamedTemporaryFile(dir=destination.parent, delete=False) as pending:
        pending.write(content)
        pending_path = Path(pending.name)
    try:
        pending_path.replace(destination)
    finally:
        pending_path.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
