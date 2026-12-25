"""Scan a source tree without printing any matches or secrets."""

import argparse
import re
import tempfile
from pathlib import Path

MARKERS = [
    "xinbio" + ".xyz",
    "study." + "xinbio",
    "8." + "134.",
    "10." + "88.",
    "10." + "99.",
    "bio" + "2026",
    "BEGIN " + "PRIVATE KEY",
]
BAD = re.compile(
    "|".join(map(re.escape, MARKERS))
    + r"|\bs[k]-[a-z0-9_-]{12,}|BEGIN (?:RSA |EC |OPENSSH )PRIVATE KEY|(?:gh[pousr]_|github_pat_|AKIA|AIza|xox[baprs]-)[\w-]{12,}|(?:api[_-]?key|access[_-]?token)\s*[:=]\s*['\"]?[a-z0-9_-]{22,}",
    re.I,
)
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".ico", ".gif"}
DIRTY = re.compile(
    r"^\.env(?:$|\.(?!example$))|\.bak|\.db(?:-wal|-shm)?$|\.(?:gpg|jks|pyc|pem)$|^go-captcha-service-linux-"
    + "amd64",
    re.I,
)


def scan(root):
    errors = []
    for p in sorted(root.rglob("*")):
        rel = p.relative_to(root)
        if ".git" in rel.parts:
            continue
        if p.is_symlink() or DIRTY.search(p.name) or BAD.search(p.name):
            errors.append(("dirty path", rel))
        elif p.is_file():
            if p.stat().st_size > 5 * 1024**2:
                errors.append(("oversize", rel))
            elif p.suffix.lower() not in IMAGE_EXTS and BAD.search(p.read_bytes().decode("latin1")):
                errors.append(("sensitive content", rel))
    env, conf, compose = [
        root / name
        for name in (".env.example", "backend/app/config.py", "docker-compose.yml")
    ]
    for p in (env, conf, compose):
        if not p.is_file() or p.is_symlink():
            errors.append(("missing", p.name))
    if all(p.is_file() and not p.is_symlink() for p in (env, conf, compose)):
        refs = re.sub(r"(?m)#.*$", "", conf.read_text(encoding="utf-8") + "\n" + compose.read_text(encoding="utf-8"))
        for line in env.read_text(encoding="utf-8").splitlines():
            if line.strip() and not line.lstrip().startswith("#"):
                key = line.partition("=")[0].strip()
                if not re.fullmatch("[A-Z][A-Z_0-9]*", key) or not re.search(
                    r"\b" + key + r"\b", refs
                ):
                    errors.append(("unused or invalid variable", key))
    return errors


def self_test():
    with tempfile.TemporaryDirectory() as d:
        root = Path(d)
        (root / "backend/app").mkdir(parents=True)
        (root / "backend/app/config.py").write_text(
            'import os\nsite = os.getenv("SITE_NAME")'
        )
        (root / "docker-compose.yml").touch()
        env = root / ".env.example"
        env.write_text("SITE_NAME=\n")
        assert not scan(root)
        for name in [
            ".env",
            "a.bak.2",
            "test.db",
            "a.db-wal",
            "a.db-shm",
            "a.gpg",
            "a.jks",
            "go-captcha-service-linux-" + "amd64",
        ]:
            p = root / name
            p.touch()
            assert scan(root)
            p.unlink()
        p = root / "sample"
        for marker in MARKERS + ["s" + "k-" + "x" * 32, "gh" + "p_" + "a" * 30]:
            p.write_text(marker)
            assert scan(root)
        p.write_bytes(bytes(5 * 1024**2 + 1))
        assert scan(root)
        p.unlink()
        env.write_text("UNUSED_OPTION=")
        assert scan(root)
        print("Negative fixtures passed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument(
        "root", type=Path, nargs="?", default=Path(__file__).resolve().parents[1]
    )
    args = parser.parse_args()
    if args.self_test:
        self_test()
    issues = scan(args.root)
    for kind, path in issues:
        print(kind, BAD.sub("[redacted]", str(path)))
    print(f"OSS scan: {len(issues)} findings")
    raise SystemExit(bool(issues))
