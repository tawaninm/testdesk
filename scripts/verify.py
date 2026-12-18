"""One command per ticket. Exit code 0 only when every step passed.

    python scripts/verify.py docs       page spec and tokens exist and agree (S2)
    python scripts/verify.py contract   OpenAPI lints, covers every API call in docs/pages.md,
                                        migration and test plan exist (S3)
    python scripts/verify.py red|api|e2e|all|prod   added in ticket S4

Based on the web-build-workflow template (pilot-shortlink). Uses npm, not pnpm.
"""

import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REDOCLY = ["npx", "--yes", "@redocly/cli@2.95.1"]
SCREENS = ["login", "projects", "cases", "run", "bugs", "dashboard"]
API_CALL = re.compile(r"`(GET|POST|PATCH|PUT|DELETE) (/api/[^`\s]*)`")


def fail(msg: str) -> None:
    sys.exit(f"verify: FAILED: {msg}")


def run(step: str, cmd: list[str]) -> None:
    print(f"\n== {step}: {' '.join(cmd)}", flush=True)
    path = shutil.which(cmd[0])
    if not path:
        fail(f"{cmd[0]} not found on PATH")
    if subprocess.run([path, *cmd[1:]], cwd=ROOT).returncode != 0:
        fail(step)


def read(rel: str) -> str:
    p = ROOT / rel
    if not p.is_file():
        fail(f"{rel} does not exist")
    return p.read_text(encoding="utf-8")


def pages_calls() -> set[tuple[str, str]]:
    return {(m, re.sub(r"\{[^}]+\}", "{}", p)) for m, p in API_CALL.findall(read("docs/pages.md"))}


def docs() -> None:
    pages = read("docs/pages.md")
    for s in SCREENS:
        m = re.search(rf"^## Screen: {s}\b(.*?)(?=^## |\Z)", pages, re.M | re.S)
        if not m:
            fail(f"docs/pages.md has no '## Screen: {s}' section")
        body = m.group(1)
        for need in ("States:", "API:"):
            if need not in body:
                fail(f"screen {s} has no '{need}' line")
    tokens = json.loads(read("design/tokens.json"))
    for group in ("color", "space", "radius", "font"):
        if group not in tokens:
            fail(f"design/tokens.json has no '{group}' group")
    if not pages_calls():
        fail("docs/pages.md lists no API calls")
    print(f"docs: {len(SCREENS)} screens, {len(pages_calls())} API calls, token groups ok")


def contract() -> None:
    docs()
    run("openapi lint", [*REDOCLY, "lint", "contract/openapi.yaml"])
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "openapi.json"
        run("openapi bundle", [*REDOCLY, "bundle", "contract/openapi.yaml", "-o", str(out)])
        spec = json.loads(out.read_text(encoding="utf-8"))
    have = {(m.upper(), "/api" + re.sub(r"\{[^}]+\}", "{}", p))
            for p, ops in spec["paths"].items() for m in ops if m in ("get", "post", "patch", "put", "delete")}
    missing = sorted(pages_calls() - have)
    if missing:
        fail("calls in docs/pages.md missing from OpenAPI: " + ", ".join(f"{m} {p}" for m, p in missing))
    sql = read("db/migrations/001_init.sql")
    for table in ("users", "sessions", "projects", "members", "test_cases", "runs", "run_cases", "bugs"):
        if not re.search(rf"create table {table}\b", sql, re.I):
            fail(f"001_init.sql has no table {table}")
    plan = read("docs/test-plan.md")
    for i in range(1, 11):
        if not re.search(rf"\bAC{i}\b", plan):
            fail(f"docs/test-plan.md does not cover AC{i}")
    for a in ("A01", "A02", "A03", "A04", "A05", "A07", "A08", "A09"):
        if a not in plan:
            fail(f"docs/test-plan.md has no OWASP {a} case")
    print(f"contract: {len(have)} operations, every page call covered, 8 tables, AC1-AC10 and OWASP cases present")


if __name__ == "__main__":
    targets = {"docs": docs, "contract": contract}
    if len(sys.argv) < 2 or sys.argv[1] not in targets:
        sys.exit(__doc__)
    targets[sys.argv[1]]()
    print("\nverify: PASS")
