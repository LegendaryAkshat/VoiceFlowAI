"""Export the real studio and a self-contained WebAssembly runtime for GitHub Pages."""

import json
import os
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
PYODIDE = WEB / "node_modules" / "pyodide"
VERSION = json.loads((PYODIDE / "package.json").read_text())["version"]
LOCK = json.loads((PYODIDE / "pyodide-lock.json").read_text())["packages"]
CACHE = ROOT / ".local" / "wheels" / VERSION
OUT = WEB / "out" / "runtime"
# Only application modules used in the browser. Never copy the workspace or its database.
MODULES = ["__init__", "db", "actions", "agent", "operations", "knowledge", "routing", "browser"]


def fetch(name):
    spec = LOCK[name]
    wheel = CACHE / spec["file_name"]
    if not wheel.exists() or sha256(wheel.read_bytes()).hexdigest() != spec["sha256"]:
        url = f"https://cdn.jsdelivr.net/pyodide/v{VERSION}/full/{wheel.name}"
        with urlopen(url, timeout=60) as response:
            data = response.read()
        if sha256(data).hexdigest() != spec["sha256"]:
            raise ValueError(f"Wheel integrity check failed for {name}")
        wheel.write_bytes(data)
    print(f"Verified {wheel.name}")
    return wheel


def wheels():
    CACHE.mkdir(parents=True, exist_ok=True)
    packages = {"sqlalchemy", "tzdata"}
    while missing := {d for p in packages for d in LOCK[p]["depends"]} - packages:
        packages.update(missing)
    with ThreadPoolExecutor(max_workers=4) as pool:
        return list(pool.map(fetch, sorted(packages)))


def package():
    dependencies = wheels()
    if "--fetch-only" in sys.argv:
        return
    subprocess.run(["node", "scripts/voice-assets.mjs"], check=True, cwd=WEB)
    if "--assets-only" not in sys.argv:
        subprocess.run(
            ["node", "node_modules/next/dist/bin/next", "build"],
            check=True,
            cwd=WEB,
            env={
                **os.environ,
                "NEXT_TELEMETRY_DISABLED": "1",
                "NEXT_PUBLIC_PAGES_PATH": "/VoiceFlowAI",
            },
        )
    OUT.mkdir(parents=True, exist_ok=True)
    for filename in (
        "pyodide.js",
        "pyodide.asm.js",
        "pyodide.asm.wasm",
        "python_stdlib.zip",
        "pyodide-lock.json",
    ):
        shutil.copyfile(PYODIDE / filename, OUT / filename)
    for wheel in dependencies:
        shutil.copyfile(wheel, OUT / wheel.name)
    with ZipFile(OUT / "voiceflow.zip", "w", compression=ZIP_DEFLATED) as archive:
        for name in MODULES:
            path = ROOT / "voiceflow" / f"{name}.py"
            archive.write(path, path.relative_to(ROOT))
    subprocess.run(["node", "scripts/build-worker.mjs"], check=True, cwd=WEB)
    (WEB / "out" / ".nojekyll").touch()


if __name__ == "__main__":
    package()
