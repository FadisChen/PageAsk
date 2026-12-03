"""Copy Deskmate's Luna sprites into the extension as WebP.

Usage: uv run --with pillow python tools/import-luna-deskmate.py <Deskmate repo>
"""
import subprocess
import sys
from pathlib import Path

from PIL import Image

OUT = Path(__file__).resolve().parent.parent / "avatars/luna"
PREFIX = "luna_real_"


def main(deskmate):
    source = deskmate / "app/src/main/res/drawable-nodpi"
    files = sorted(source.glob(f"{PREFIX}*.png"))
    if not files:
        sys.exit(f"no {PREFIX}*.png in {source}")
    OUT.mkdir(parents=True, exist_ok=True)
    for file in files:
        image = Image.open(file).convert("RGBA")
        image.save(OUT / f"{file.stem.removeprefix(PREFIX)}.webp", quality=92, alpha_quality=100, method=6)
    commit = subprocess.run(["git", "-C", str(deskmate), "log", "-1", "--format=%h %s", "--", str(source.relative_to(deskmate))],
                            capture_output=True, text=True, encoding="utf-8", check=True).stdout.strip()
    (OUT / "SOURCE.md").write_text(
        f"Luna sprites copied from Deskmate (`{commit}`); do not edit by hand.\n\n"
        "Regenerate: `uv run --with pillow python tools/import-luna-deskmate.py <Deskmate repo>`\n",
        encoding="utf-8", newline="\n")
    total = sum(f.stat().st_size for f in OUT.glob("*.webp"))
    print(f"{len(files)} sprites, {total / 1024 / 1024:.2f} MiB -> {OUT}")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
