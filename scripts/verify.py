"""One command per ticket. Exit code 0 only when every step passed.

    python scripts/verify.py docs       page spec and tokens exist and agree (S2)
    python scripts/verify.py contract   OpenAPI lints, covers every API call in docs/pages.md,
                                        migration and test plan exist (S3)
    python scripts/verify.py red        typecheck, lint and type generation pass; every unit and
                                        integration test file fails, and only with "not implemented" (S4)
    python scripts/verify.py slice auth bugStatus ...
                                        the same checks, and every test in the named files passes (one code ticket)
    python scripts/verify.py api        the same checks, and every test passes (S5)
    python scripts/verify.py e2e [auth projects ...]
                                        the same checks, the web build, and every Cypress spec (or the named ones)
                                        passes against the app on a throwaway database (S6)
    python scripts/verify.py postman    the Postman collection calls every operation of the contract, and passes
                                        against the app on a throwaway database (S7)
    python scripts/verify.py mcp        the MCP server in mcp/ passes its tests over stdio, against the app on a
                                        throwaway database (T4)
    python scripts/verify.py all        docs, contract, api, mcp, postman, e2e (S7)
    python scripts/verify.py prod [url] the deployed app answers, the Postman collection passes against it, and a
                                        visitor gets through every page in a browser (S8)

Based on the web-build-workflow template (pilot-shortlink). Uses npm, not pnpm.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REDOCLY = ["npx", "--yes", "@redocly/cli@2.95.1"]
NEWMAN = ["npx", "--yes", "newman@6.2.3"]
COLLECTION = "postman/testdesk.postman_collection.json"
SCREENS = ["login", "verify-email", "projects", "cases", "run", "bugs", "dashboard"]
TABLES = {
    "001_init.sql": ["users", "sessions", "projects", "members", "test_cases", "runs", "run_cases", "bugs"],
    "002_social_login.sql": ["oauth_accounts", "oauth_states", "oauth_attempts", "member_attempts", "email_tokens"],
    "003_api_tokens.sql": ["api_tokens"],
}
ACS = range(1, 25)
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


def luminance(hex_colour: str) -> float:
    channels = [int(hex_colour[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    r, g, b = (c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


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
    # A project's colour is picked by its id, so every one of them must carry white text (WCAG 1.4.3)
    for name, value in tokens["color"]["line"].items():
        ratio = 1.05 / (luminance(value) + 0.05)
        if ratio < 4.5:
            fail(f"color.line.{name} {value} is {ratio:.2f}:1 with white, needs 4.5:1")
    if not pages_calls():
        fail("docs/pages.md lists no API calls")
    print(f"docs: {len(SCREENS)} screens, {len(pages_calls())} API calls, token groups ok")


def contract_calls() -> set[tuple[str, str]]:
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "openapi.json"
        run("openapi bundle", [*REDOCLY, "bundle", "contract/openapi.yaml", "-o", str(out)])
        spec = json.loads(out.read_text(encoding="utf-8"))
    return {(m.upper(), "/api" + re.sub(r"\{[^}]+\}", "{}", p))
            for p, ops in spec["paths"].items() for m in ops if m in ("get", "post", "patch", "put", "delete")}


def contract() -> None:
    docs()
    run("openapi lint", [*REDOCLY, "lint", "contract/openapi.yaml"])
    have = contract_calls()
    missing = sorted(pages_calls() - have)
    if missing:
        fail("calls in docs/pages.md missing from OpenAPI: " + ", ".join(f"{m} {p}" for m, p in missing))
    for name, tables in TABLES.items():
        sql = read(f"db/migrations/{name}")
        for table in tables:
            if not re.search(rf"create table {table}\b", sql, re.I):
                fail(f"{name} has no table {table}")
    plan = read("docs/test-plan.md")
    for i in ACS:
        if not re.search(rf"\bAC{i}\b", plan):
            fail(f"docs/test-plan.md does not cover AC{i}")
    for a in ("A01", "A02", "A03", "A04", "A05", "A07", "A08", "A09"):
        if a not in plan:
            fail(f"docs/test-plan.md has no OWASP {a} case")
    print(f"contract: {len(have)} operations, every page call covered, {sum(map(len, TABLES.values()))} tables, {len(ACS)} acceptance criteria and OWASP cases present")


NPM = ["npm.cmd" if sys.platform == "win32" else "npm"]
NOT_BUILT = ("not_implemented", "not implemented")


def static_checks() -> None:
    run("install from lockfile", [*NPM, "ci", "--no-audit", "--no-fund"])
    run("types from contract", [*NPM, "run", "gen:api"])
    if subprocess.run(["git", "diff", "--quiet", "--", "shared/api.ts"], cwd=ROOT).returncode != 0:
        fail("shared/api.ts is out of date with contract/openapi.yaml; commit the output of npm run gen:api")
    run("typecheck", [*NPM, "run", "typecheck"])
    run("lint", [*NPM, "run", "lint"])


def vitest_report(files: list[str] | None = None) -> dict:
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "vitest.json"
        print(f"\n== vitest run {' '.join(files or ['(unit + int)'])}", flush=True)
        subprocess.run([shutil.which("npx") or "npx", "vitest", "run", *(files or []), "--reporter=json", f"--outputFile={out}"], cwd=ROOT)
        if not out.is_file():
            fail("vitest wrote no report (it crashed before running tests)")
        return json.loads(out.read_text(encoding="utf-8"))


def red() -> None:
    static_checks()
    report = vitest_report()
    files = report["testResults"]
    if len(files) < 7:
        fail(f"expected at least 7 test files (AC1-AC7), found {len(files)}")
    for f in files:
        name = Path(f["name"]).name
        if f.get("message"):
            fail(f"{name} did not run its tests (setup error): {f['message'][:300]}")
        failed = [t for t in f["assertionResults"] if t["status"] == "failed"]
        if not failed:
            fail(f"{name}: no test fails, so it does not prove anything yet")
        for t in failed:
            msg = " ".join(t["failureMessages"])
            if not any(k in msg for k in NOT_BUILT):
                fail(f"{name} > {t['title']} fails for another reason: {msg[:300]}")
    total = sum(len(f["assertionResults"]) for f in files)
    print(f"red: {len(files)} files, {report['numFailedTests']} of {total} tests fail, all with 'not implemented'")


def slice_() -> None:
    names = sys.argv[2:]
    if not names:
        fail("name the test files, e.g. verify.py slice auth ratelimit")
    files = [str(p.relative_to(ROOT)).replace("\\", "/") for n in names for p in ROOT.glob(f"server/**/{n}.test.ts")]
    if len(files) != len(names):
        fail(f"some of {names} have no server/**/<name>.test.ts")
    green(files)


def api() -> None:
    green(None)


def green(files: list[str] | None) -> None:
    static_checks()
    report = vitest_report(files)
    for f in report["testResults"]:
        if f.get("message"):
            fail(f"{Path(f['name']).name}: {f['message'][:300]}")
    if report["numFailedTests"] or not report["numPassedTests"]:
        bad = [f"{Path(f['name']).name} > {t['title']}" for f in report["testResults"]
               for t in f["assertionResults"] if t["status"] == "failed"]
        fail(f"{len(bad)} tests fail: " + "; ".join(bad[:15]))
    print(f"api: {report['numPassedTests']} tests pass")


APP_URL = "http://localhost:4173"
PROD_URL = "https://testdesk-five.vercel.app"
ANSI = re.compile(r"\x1b\[[0-9;]*m")


def app_is_up() -> bool:
    try:
        with urllib.request.urlopen(f"{APP_URL}/api/health", timeout=2) as res:
            return res.status == 200
    except OSError:
        return False


@contextmanager
def local_app():
    """The built app on a throwaway database with the sample data."""
    if app_is_up():
        fail(f"something already runs on {APP_URL}; stop it first, or the tests would check the wrong build")
    server = subprocess.Popen([shutil.which("node") or "node", "scripts/local-server.ts"], cwd=ROOT, stdout=subprocess.DEVNULL)
    try:
        deadline = time.monotonic() + 60
        while not app_is_up():
            if server.poll() is not None or time.monotonic() > deadline:
                fail("scripts/local-server.ts did not start")
            time.sleep(0.5)
        yield
    finally:
        server.terminate()
        server.wait()


def postman() -> None:
    def calls(items):
        for item in items:
            if "item" in item:
                yield from calls(item["item"])
            else:
                path = item["request"]["url"]["raw"].removeprefix("{{baseUrl}}").split("?")[0]
                yield item["request"]["method"], re.sub(r"\{\{\w+\}\}", "{}", path)

    missing = contract_calls() - set(calls(json.loads(read(COLLECTION))["item"]))
    if missing:
        fail(f"{COLLECTION} never calls: {sorted(missing)}")
    with local_app():
        newman(APP_URL)


def newman(url: str) -> None:
    run("postman", [*NEWMAN, "run", COLLECTION, "--env-var", f"baseUrl={url}", "--reporters", "cli", "--reporter-cli-no-success-assertions"])


def prod() -> None:
    """The collection removes the project it makes; the smoke spec only reads."""
    url = (sys.argv[2:] or [PROD_URL])[0].rstrip("/")
    with urllib.request.urlopen(f"{url}/api/health", timeout=30) as res:
        print(f"{url}/api/health: {res.status} {res.read().decode()}")
    newman(url)
    env = {k: v for k, v in os.environ.items() if k != "ELECTRON_RUN_AS_NODE"}
    res = subprocess.run([shutil.which("npx") or "npx", "cypress", "run", "--config", f"specPattern=cypress/smoke/*.cy.ts,baseUrl={url}"],
                         cwd=ROOT, env=env)
    if res.returncode:
        fail("smoke test in the browser")


def cypress(specs: list[Path]) -> tuple[int, int, str]:
    """All specs in one Cypress process, one after the other. Starting several at once took a minute each and
    starved the API next to them: a sign-up that takes 0.2 s took up to 9 s, and tests timed out at random."""
    env = {k: v for k, v in os.environ.items() if k != "ELECTRON_RUN_AS_NODE"}
    names = ",".join(s.relative_to(ROOT).as_posix() for s in specs)
    res = subprocess.run([shutil.which("npx") or "npx", "cypress", "run", "--spec", names],
                         cwd=ROOT, env=env, capture_output=True, text=True, encoding="utf-8", errors="replace")
    out = ANSI.sub("", res.stdout + res.stderr)
    passed, failed = (sum(map(int, re.findall(rf"{k}:\s+(\d+)", out))) for k in ("Passing", "Failing"))
    # A crash before the first test exits non-zero with no counts; a pass needs exit 0 and tests from every spec
    ran = len(re.findall(r"Passing:\s+[1-9]", out))
    return passed, failed or int(res.returncode != 0 or ran != len(specs)), out


def e2e() -> None:
    specs = sorted((ROOT / "cypress/e2e").glob("*.cy.ts"))
    if names := sys.argv[2:]:
        specs = [s for s in specs if s.name.removesuffix(".cy.ts") in names]
        if len(specs) != len(names):
            fail(f"some of {names} have no cypress/e2e/<name>.cy.ts")
    static_checks()
    run("web build", [*NPM, "run", "build"])
    with local_app():
        print(f"\n== cypress: {', '.join(s.name for s in specs)}", flush=True)
        passed, failed, out = cypress(specs)
    if failed:
        print(out[-20000:])
        fail(f"e2e: {passed} pass, {failed} fail")
    print(f"e2e: {passed} tests pass in {len(specs)} specs")


def mcp() -> None:
    """The MCP server in mcp/, over stdio, against the API on a throwaway database."""
    run("install the MCP server from its lockfile", [*NPM, "ci", "--prefix", "mcp", "--no-audit", "--no-fund"])
    run("MCP tests", [*NPM, "--prefix", "mcp", "test"])


def all_() -> None:
    for step in (contract, api, mcp, postman, e2e):  # contract starts with docs
        step()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # Cypress draws boxes that a Windows code page cannot print
    targets = {"docs": docs, "contract": contract, "red": red, "slice": slice_, "api": api, "mcp": mcp, "postman": postman, "e2e": e2e, "all": all_, "prod": prod}
    if len(sys.argv) < 2 or sys.argv[1] not in targets:
        sys.exit(__doc__)
    targets[sys.argv[1]]()
    print("\nverify: PASS")
