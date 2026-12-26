"""Random ignore lists, two opinions: this tool's and the real program's. They must be the same.

    python bench/real.py --cases 200 [--seed 1] [--only git,docker,npm,vscode,helm]

Each case is written to a real folder and given to the real git, docker, npm, vsce and helm.
"""

import argparse
import concurrent.futures
import json
import os
import pathlib
import random
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time

HERE = pathlib.Path(__file__).parent
FILES = [
    ".env",
    "api/.env",
    "api/v1/.env",
    ".env.local",
    "api/.env.local",
    "config/prod.env",
    "secrets/key.pem",
    "api/secrets/key.pem",
    "id_rsa",
    "keys/id_rsa",
    "keys/id_rsa.pub",
    "db.sql",
    "backup/db.sql",
    "logs/app.log",
    "api/logs/app.log",
    "src/index.js",
    "src/a/b/c.js",
    "src/Env.js",
    "build/out.js",
    "src/build/out.js",
    "build/keep.txt",
    "docs/.hidden/note.md",
    "templates/x.yaml",
    "templates/.secret",
    "notes.txt",
    "a#b.txt",
    "[x].txt",
    "api/README.md",
    ".npmrc",
    "api/.npmrc",
    "readme.txt",
    "sub/package-lock.json",
    "test.txt~",
    "tmp/.x.swp",
]
NAMES = [
    ".env",
    ".env.*",
    "*.env",
    ".env*",
    "id_rsa",
    "id_*",
    "*.pem",
    "*.sql",
    "*.log",
    "secrets",
    "logs",
    "build",
    "keys",
    "src",
    "api",
    "config",
    "docs",
    ".hidden",
    "README.md",
    "out.js",
    "keep.txt",
    "key.pem",
    "c.js",
    "index.js",
    "Env.js",
    "env.js",
    "notes.txt",
    "readme.txt",
    "[x].txt",
    "a#b.txt",
    "v1",
    "b",
]
SHAPES = [
    "{n}",
    "{n}",
    "{n}",
    "/{n}",
    "{n}/",
    "/{n}/",
    "**/{n}",
    "**/{n}/",
    "{n}/**",
    "{n}/*",
    "api/{n}",
    "*/{n}",
    "**/{n}/**",
    "src/**/{n}",
    "./{n}",
    "api/../{n}",
    "{n}*",
    "?{n}",
    "api/**",
    "src/**",
    "**/*",
    "*",
    "**",
    "*/",
    ".*",
    ".*/",
    "**/.*",
    "[a-c]*",
    "[!a-c]*",
    "[^a-c]*",
    "*.[a-z]??",
    "\\{n}",
    "{n}\\*",
    "api/{n}/",
    "templates/{n}",
]
ODD = [
    "#{n}",
    "\\#{n}",
    " {n}",
    "{n} ",
    "{n}\\ ",
    "",
    "\t{n}",
    "/",
    "!",
    "[",
    "a[",
    "[]a]",
    "[a-",
    "\\",
    "***",
    "a**b",
    "//{n}",
    "{{a,b}}/{n}",
    "+({n})",
    "[[:alpha:]]*",
]


def line(r: random.Random, odd: float) -> str:
    n = r.choice(NAMES)
    if r.random() < odd:
        return r.choice(ODD).replace("{n}", n).replace("{{", "{").replace("}}", "}")
    text = r.choice(SHAPES).replace("{n}", n)
    return "!" + text if r.random() < 0.22 else text


def run(args: list, cwd: str, ok: tuple = (0,)) -> str | None:
    env = {
        **os.environ,
        "GIT_CONFIG_GLOBAL": "/dev/null",
        "npm_config_update_notifier": "false",
        "BUILDX_NO_DEFAULT_ATTESTATIONS": "1",
    }
    p = subprocess.run(args, cwd=cwd, capture_output=True, text=True, env=env, timeout=120)
    return p.stdout if p.returncode in ok else None


def folder(top: pathlib.Path, name: str, text: str, extra: dict | None = None) -> None:
    for f in FILES:
        p = top / f
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text("x: 1\n")
    (top / name).write_text(text, "utf-8")
    for f, t in (extra or {}).items():
        (top / f).write_text(t)


def git(top: pathlib.Path, text: str) -> list | None:
    folder(top, ".gitignore", text)
    run(["git", "init", "-q"], str(top))
    out = run(["git", "ls-files", "-z", "--others", "--exclude-standard"], str(top))
    return None if out is None else out.split("\0")


def docker(top: pathlib.Path, text: str) -> list | None:
    folder(top, ".dockerignore", text)
    recipe = top.with_name(top.name + ".Dockerfile")
    recipe.write_text("FROM scratch\nCOPY . /\n")
    tar = top.with_name(top.name + ".tar")
    if run(["docker", "build", "-q", "-f", str(recipe), "-o", f"type=tar,dest={tar}", "."], str(top)) is None:
        return None
    with tarfile.open(tar) as t:
        return [m.name for m in t if not m.isdir()]


def npm(top: pathlib.Path, text: str) -> list | None:
    folder(top, ".npmignore", text, {"package.json": '{"name":"t","version":"1.0.0"}'})
    out = run(["npm", "pack", "--dry-run", "--json", "--ignore-scripts"], str(top))
    if out is None:
        return None
    got = json.loads(out)
    return [f["path"] for f in (got[0] if isinstance(got, list) else next(iter(got.values())))["files"]]


def vscode(top: pathlib.Path, text: str) -> list | None:
    folder(
        top,
        ".vscodeignore",
        text,
        {"package.json": '{"name":"t","version":"1.0.0","publisher":"p","engines":{"vscode":"^1.80.0"}}'},
    )
    vsce = os.environ.get("VSCE", "vsce")
    out = run([vsce, "ls", "--no-dependencies"], str(top))
    return None if out is None else out.splitlines()


def helm(top: pathlib.Path, text: str) -> list | None:
    folder(top, ".helmignore", text, {"Chart.yaml": "apiVersion: v2\nname: t\nversion: 0.1.0\n"})
    lister = os.environ.get("HELM_LIST")  # Helm's own rules, compiled from its source, where helm itself is missing
    if lister:
        out = run([lister, str(top)], str(top))
        return out.splitlines() if out and "Chart.yaml" in out.splitlines() else None
    to = top.with_name(top.name + "-out")
    to.mkdir()
    if run(["helm", "package", str(top), "-d", str(to)], str(top)) is None:
        return None
    with tarfile.open(next(to.iterdir())) as t:
        return [m.name.split("/", 1)[1] for m in t if not m.isdir()]


REAL = {"git": git, "docker": docker, "npm": npm, "vscode": vscode, "helm": helm}


def one(job: tuple) -> object:
    who, text = job
    base = pathlib.Path(tempfile.mkdtemp(prefix="ships-"))
    try:
        got = REAL[who](base / "t", text)
        return "error" if got is None else sorted(set(got) & set(FILES))
    finally:
        shutil.rmtree(base, ignore_errors=True)


def main() -> int:
    a = argparse.ArgumentParser()
    a.add_argument("--cases", type=int, default=100)
    a.add_argument("--seed", type=int, default=int(time.time()))
    a.add_argument("--only", default=",".join(REAL))
    a.add_argument("--odd", type=float, default=0.06)
    o = a.parse_args()
    r = random.Random(o.seed)
    cases = ["\n".join(line(r, o.odd) for _ in range(r.choice([1, 1, 2, 3, 5]))) + "\n" for _ in range(o.cases)]
    said = json.loads(
        subprocess.run(
            ["node", str(HERE / "engine.mjs")],
            input=json.dumps({"files": FILES, "cases": cases}),
            capture_output=True,
            text=True,
            check=True,
        ).stdout
    )
    bad = 0
    for who in o.only.split(","):
        t = time.time()
        with concurrent.futures.ThreadPoolExecutor(os.cpu_count() or 2) as pool:
            real = list(pool.map(one, [(who, c) for c in cases]))
        wrong = [(c, x, s[who]) for c, x, s in zip(cases, real, said, strict=True) if x != s[who]]
        errors = sum(x == "error" for x in real)
        for c, x, s in wrong[:6]:
            print(who, json.dumps(c))
            if "error" in (x, s):
                print("   real:", x if x == "error" else "works", " here:", s if s == "error" else "works")
            else:
                print(
                    "   only the real one ships:",
                    sorted(set(x) - set(s)),
                    "\n   only we ship:",
                    sorted(set(s) - set(x)),
                )
        print(
            f"{who}: {len(cases) - len(wrong)} of {len(cases)} agree, {errors} refused by the program, "
            f"{time.time() - t:.0f} s",
            flush=True,
        )
        bad += len(wrong)
    print("seed", o.seed)
    return bool(bad)


if __name__ == "__main__":
    sys.exit(main())
