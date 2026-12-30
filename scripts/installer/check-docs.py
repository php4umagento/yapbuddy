"""Check the quick-start command fixture and README links for one edition."""

from pathlib import Path
import re
import sys


root = Path(sys.argv[1]).resolve()
public = (root / "docs/installer-commands.txt").is_file()
fixture = (
    "docs/installer-commands.txt" if public else "scripts/installer/private/commands.txt"
)
readme = (root / "README.md").read_text()
commands = (root / fixture).read_text().splitlines()
documented = [command for command in commands if command.startswith(("./yapbuddy", "bash ./yapbuddy"))]
if not documented:
    raise SystemExit(f"No commands in {fixture}")

if public and not re.search(r"^## Start on this computer\s*$", readme, flags=re.M):
    raise SystemExit("Public README lost the website's #start-on-this-computer anchor")

for target in re.findall(r"\]\(([^)\s]+)\)", readme):
    if re.match(r"^(?:[a-z]+:|#)", target):
        continue
    path = target.split("#", 1)[0]
    if not (root / path).exists():
        raise SystemExit(f"Broken README link: {target}")

expected = "./yapbuddy setup local" if public else "./yapbuddy setup dev"
if expected not in documented or expected not in readme:
    raise SystemExit(f"Missing quick-start command: {expected}")
