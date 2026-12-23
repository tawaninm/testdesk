// AC8: CSV export of cases and of a run's results. UTF-8 with BOM so Excel and Google Sheets read Thai,
// the contract's columns, RFC 4180 quoting, CRLF rows, and the formula injection guard (A05): a cell that
// starts with = + - @ tab or CR gets a leading single quote. Also scoping (A01) and the download headers.
import { describe, expect, it } from "vitest";
import { expectError, newCase, newProject, newRun, ok, setResult, signup, type Client, type S } from "./helpers.ts";

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const CASE_COLUMNS = ["id", "title", "priority", "tags", "preconditions", "steps", "expected_result", "updated_at"];
const RUN_COLUMNS = ["case_title", "priority", "result", "note", "updated_by", "updated_at"];

type Csv = { status: number; headers: Record<string, string>; bytes: Buffer; rows: string[][]; raw: string };

/** GET a CSV and keep the raw bytes, so the BOM and line endings can be checked. */
async function getCsv(c: Client, path: string): Promise<Csv> {
  const res = await c
    .send("get", path)
    .buffer(true)
    .parse((r, done) => {
      const parts: Buffer[] = [];
      r.on("data", (d: Buffer) => parts.push(d));
      r.on("end", () => done(null, Buffer.concat(parts)));
    });
  const bytes = res.body as Buffer;
  const raw = bytes.toString("utf8");
  return { status: res.status, headers: res.headers, bytes, raw, rows: res.status === 200 ? parseCsv(raw.replace(/^\uFEFF/, "")) : [] };
}

/** Minimal RFC 4180 reader: quoted cells, doubled quotes, CRLF rows, newlines inside quotes. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\r" && text[i + 1] === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; i++; }
    else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const byColumn = (csv: Csv) => csv.rows.slice(1).map((r) => Object.fromEntries(csv.rows[0]!.map((h, i) => [h, r[i]])));

describe("cases export", () => {
  it("is UTF-8 with a BOM, CRLF rows, the contract's header and a download name made of safe characters only", async () => {
    const { client } = await signup();
    const p = await newProject(client, 'Shop "Q4", ร้านค้า\r\nX-Evil: 1');
    await newCase(client, p.id);
    const csv = await getCsv(client, `/projects/${p.id}/cases/export`);
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toMatch(/^text\/csv; charset=utf-8/i);
    expect(csv.bytes.subarray(0, 3).equals(BOM)).toBe(true);
    expect(csv.raw.replace(/^\uFEFF/, "").split("\r\n")[0]).toBe(CASE_COLUMNS.join(","));
    expect(csv.raw).not.toMatch(/[^\r]\n/); // no cell here holds a newline, so every LF must follow a CR
    const disposition = csv.headers["content-disposition"] ?? "";
    expect(disposition).toMatch(/^attachment; filename="[A-Za-z0-9._-]+\.csv"$/);
    expect(csv.headers["x-evil"]).toBeUndefined();
  });

  it("writes one row per live case with key, Thai text, tags, numbered steps and an ISO time", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const tc = await newCase(client, p.id, {
      title: "ชำระเงินด้วยบัตร, แบบ \"บันทึกไว้\"",
      preconditions: "เข้าสู่ระบบแล้ว\nมีสินค้าในตะกร้า",
      steps: [
        { action: "เปิดตะกร้า", expected: "เห็นปุ่มชำระเงิน" },
        { action: "กดชำระเงิน", expected: "ฟอร์มบัตรเปิดขึ้น" },
      ],
      tags: ["checkout", "บัตร"],
      priority: "critical",
    });
    const gone = await newCase(client, p.id, { title: "Deleted case" });
    ok(await client.delete(`/projects/${p.id}/cases/${gone.id}`), 204);
    const csv = await getCsv(client, `/projects/${p.id}/cases/export`);
    const rows = byColumn(csv);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      id: tc.key,
      title: 'ชำระเงินด้วยบัตร, แบบ "บันทึกไว้"',
      priority: "critical",
      tags: "checkout, บัตร",
      preconditions: "เข้าสู่ระบบแล้ว\nมีสินค้าในตะกร้า",
      steps: "1. เปิดตะกร้า -> เห็นปุ่มชำระเงิน\n2. กดชำระเงิน -> ฟอร์มบัตรเปิดขึ้น",
      expected_result: tc.expectedResult,
      updated_at: tc.updatedAt,
    });
  });

  it.each([
    ["=HYPERLINK(\"http://evil.test\",\"x\")"],
    ["+1+1"],
    ["-2+3"],
    ["@SUM(A1)"],
    ["\tcmd"],
    ["\rcmd"],
  ])("a title starting with %j gets a leading quote", async (title) => {
    const { client } = await signup();
    const p = await newProject(client);
    await newCase(client, p.id, { title, preconditions: "=cmd|' /C calc'!A0", tags: ["@team"] });
    const row = byColumn(await getCsv(client, `/projects/${p.id}/cases/export`))[0]!;
    expect(row.title).toBe(`'${title}`);
    expect(row.tags).toBe("'@team");
    expect(row.preconditions).toBe("'=cmd|' /C calc'!A0");
  });

  it("= or - later in a cell is left alone, and a steps cell starts with its number so it needs no quote", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    await newCase(client, p.id, { title: "Total = price - discount", steps: [{ action: "=1+1", expected: "ok" }] });
    const row = byColumn(await getCsv(client, `/projects/${p.id}/cases/export`))[0]!;
    expect(row.title).toBe("Total = price - discount");
    expect(row.steps).toBe("1. =1+1 -> ok");
  });

  it("q and tag filter the export like the list, with no paging, newest first", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const a = await newCase(client, p.id, { title: "Pay A", tags: ["checkout"] });
    await newCase(client, p.id, { title: "Login", tags: ["auth"] });
    const b = await newCase(client, p.id, { title: "Pay B", tags: ["checkout"] });
    const ids = async (q: string) => byColumn(await getCsv(client, `/projects/${p.id}/cases/export${q}`)).map((r) => r.id);
    expect(await ids("?q=pay")).toEqual([b.key, a.key]);
    expect(await ids("?tag=auth")).toHaveLength(1);
    expect(await ids("")).toHaveLength(3);
    expect(await ids("?q=nothing-matches")).toEqual([]);
  });

  it("a project with no cases gives the header row only", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const csv = await getCsv(client, `/projects/${p.id}/cases/export`);
    expect(csv.rows).toEqual([CASE_COLUMNS]);
  });

  it("a member can export; a stranger gets JSON 404 and no CSV", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    await newCase(client, p.id);
    const member = await signup("Mint");
    ok(await client.post(`/projects/${p.id}/members`, { email: member.email }), 201);
    expect((await getCsv(member.client, `/projects/${p.id}/cases/export`)).status).toBe(200);
    const stranger = await signup("Stranger");
    expectError(await stranger.client.get(`/projects/${p.id}/cases/export`), 404, "not_found");
    expectError(await member.client.get(`/projects/${p.id}/cases/export?q=${"x".repeat(201)}`), 400, "validation_failed");
  });
});

describe("run export", () => {
  async function runWithResults() {
    const { client, user } = await signup("Ploy");
    const p = await newProject(client);
    const pay = await newCase(client, p.id, { title: "Pay with a saved card", priority: "high" });
    const refund = await newCase(client, p.id, { title: "=Refund an order", priority: "low" });
    const run = await newRun(client, p.id, [pay.id, refund.id]);
    const rc = run.cases[0]!;
    const saved = ok<S["RunCase"]>(
      await client.patch(`/projects/${p.id}/runs/${run.id}/cases/${rc.id}`, { result: "fail", note: "-ปุ่มไม่ตอบสนอง, ลองสองครั้ง", version: 0 }),
      200,
    );
    return { client, user, p, run, saved };
  }

  it("has the contract's columns, one row per run case in run order, and the guard on every text cell", async () => {
    const { client, user, p, run, saved } = await runWithResults();
    const csv = await getCsv(client, `/projects/${p.id}/runs/${run.id}/export`);
    expect(csv.status).toBe(200);
    expect(csv.bytes.subarray(0, 3).equals(BOM)).toBe(true);
    expect(csv.rows[0]).toEqual(RUN_COLUMNS);
    expect(byColumn(csv)).toEqual([
      { case_title: "Pay with a saved card", priority: "high", result: "fail", note: "'-ปุ่มไม่ตอบสนอง, ลองสองครั้ง", updated_by: user.displayName, updated_at: saved.updatedAt },
      { case_title: "'=Refund an order", priority: "low", result: "untested", note: "", updated_by: "", updated_at: run.cases[1]!.updatedAt },
    ]);
    expect(csv.headers["content-disposition"] ?? "").toMatch(/^attachment; filename="[A-Za-z0-9._-]+\.csv"$/);
  });

  it("a closed run can still be exported", async () => {
    const { client, p, run } = await runWithResults();
    ok(await client.post(`/projects/${p.id}/runs/${run.id}/close`), 200);
    expect((await getCsv(client, `/projects/${p.id}/runs/${run.id}/export`)).rows).toHaveLength(3);
  });

  it("a run of my other project, an unknown run and a malformed id are JSON 404", async () => {
    const { client, run } = await runWithResults();
    const other = await newProject(client, "Other");
    expectError(await client.get(`/projects/${other.id}/runs/${run.id}/export`), 404, "not_found");
    expectError(await client.get(`/projects/${other.id}/runs/00000000-0000-4000-8000-000000000000/export`), 404, "not_found");
    expectError(await client.get(`/projects/${other.id}/runs/not-a-uuid/export`), 404, "not_found");
  });

  it("a result set after the copy is what the export shows; later case edits are not", async () => {
    const { client, p, run } = await runWithResults();
    const caseId = run.cases[0]!.caseId!;
    ok(await client.patch(`/projects/${p.id}/cases/${caseId}`, { title: "Renamed later" }), 200);
    await setResult(client, p.id, ok<S["RunDetail"]>(await client.get(`/projects/${p.id}/runs/${run.id}`), 200), 1, "pass");
    const rows = byColumn(await getCsv(client, `/projects/${p.id}/runs/${run.id}/export`));
    expect(rows.map((r) => [r.case_title, r.result])).toEqual([["Pay with a saved card", "fail"], ["'=Refund an order", "pass"]]);
  });
});
