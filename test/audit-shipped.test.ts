import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";

const script = resolve("scripts/audit-shipped.mjs");
const header = "Package   Version   Licence (tab-separated)";
const name = "@fixture/bundled";
const row = name + "\t1.0.0\tMIT";
const section = "----- " + name + "@1.0.0 -----";
const notices = [header, row, "", section, "", "Licence text."].join("\n");
let root: string;
let noticesPath: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "audit-shipped-"));
  mkdirSync(join(root, "bin"));
  mkdirSync(join(root, "release"));
  noticesPath = join(root, "release", "THIRD-PARTY-NOTICES.txt");
  writeFileSync(noticesPath, notices);
  writeFileSync(join(root, "bin", "bun"), `#!/bin/sh
set -eu
[ "$#" -eq 4 ] && [ "$*" = "--no-env-file audit --production --json" ] || exit 2
/bin/cat reply.json
read -r status < exit-code
exit "$status"
`, { mode: 0o755 });
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function run(reply: unknown, exitCode = 1) {
  writeFileSync(join(root, "reply.json"), typeof reply === "string" ? reply : JSON.stringify(reply));
  writeFileSync(join(root, "exit-code"), exitCode + "\n");
  const result = spawnSync(process.execPath, [script], {
    cwd: root, env: { PATH: join(root, "bin") }, encoding: "utf8",
  });
  if (result.error) throw result.error;
  expect(result.signal, result.stderr).toBeNull();
  return { code: result.status, lines: result.stdout.trimEnd().split("\n"), stderr: result.stderr };
}

function expectUnknown(result: ReturnType<typeof run>) {
  expect(result.code).not.toBe(0);
  expect(result.lines, result.stderr).toEqual([expect.stringMatching(/^AUDIT_SHIPPED status=FAIL reason=[a-z]+$/)]);
}

function entry(severity: string, id = 42) {
  return { id, severity, title: "Free text stays out of the log", vulnerable_versions: ">=9" };
}

test("empty-set-is-red", () => {
  const reply = { outside: [entry("high")] };
  rmSync(noticesPath);
  expectUnknown(run(reply));
  for (const invalid of [
    header + "\n\n", notices.replace(section, ""),
    ...["pkg\t1", "pkg\t1\tMIT\textra", "\t1\tMIT", "pkg\t\tMIT", "pkg\t1\t", "no tabs"]
      .map(badRow => notices.replace(row, row + "\n" + badRow)),
  ]) {
    writeFileSync(noticesPath, invalid);
    expectUnknown(run(reply));
  }
});

test("unreadable-reply-is-red", () => {
  for (const reply of ["", "not json", "[]", "null", { outside: {} },
    { outside: [{ id: 1 }] }, { outside: [{ severity: 3 }] }]) {
    expectUnknown(run(reply));
  }
  rmSync(join(root, "bin", "bun"));
  expectUnknown(run({ outside: [entry("low")] }));
});

test("bundled-high-is-red", () => {
  for (const severity of ["high", "critical"]) {
    for (const exitCode of [1, 0]) {
      const result = run({ [name]: [entry(severity)] }, exitCode);
      expect(result.code).not.toBe(0);
      expect(result.lines, result.stderr).toEqual([
        name + " 42 " + severity, "AUDIT_SHIPPED packages=1 advisories=1 status=FAIL",
      ]);
    }
  }
});

test("unbundled-high-is-green", () => {
  const result = run({ outside: [entry("high")] });
  expect(result.code, result.stderr).toBe(0);
  expect(result.lines).toEqual(["AUDIT_SHIPPED packages=1 advisories=0 status=PASS"]);
});

test("clean-reply-is-green", () => {
  for (const reply of [{}, { [name]: [] }]) {
    const result = run(reply, 0);
    expect(result.code, result.stderr).toBe(0);
    expect(result.lines).toEqual(["AUDIT_SHIPPED packages=1 advisories=0 status=PASS"]);
  }
});

test("bundled-moderate-is-green", () => {
  const result = run({ [name]: [entry("low"), entry("moderate")] });
  expect(result.code, result.stderr).toBe(0);
  expect(result.lines).toEqual(["AUDIT_SHIPPED packages=1 advisories=0 status=PASS"]);
  const mixed = run({ [name]: [entry("moderate"), entry("high", 43)] });
  expect(mixed.code).not.toBe(0);
  expect(mixed.lines).toEqual([name + " 43 high", "AUDIT_SHIPPED packages=1 advisories=1 status=FAIL"]);
});

test("parses-real-notices", () => {
  execFileSync("bun", ["--no-env-file", "--no-install", "scripts/release-notices/index.mjs",
    "test/fixtures/audit-shipped/metafile.json", noticesPath], { env: { PATH: process.env.PATH } });
  const result = run({ commander: [entry("high", 1)], dotenv: [entry("critical", 2)], zod: [entry("high", 3)] });
  expect(result.code).not.toBe(0);
  expect(result.lines.at(-1), result.stderr).toBe("AUDIT_SHIPPED packages=2 advisories=2 status=FAIL");
  expect(result.lines.slice(0, -1).sort()).toEqual(["commander 1 high", "dotenv 2 critical"]);
});
