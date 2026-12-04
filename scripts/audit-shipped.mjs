import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

function bundledPackages() {
  const lines = readFileSync("release/THIRD-PARTY-NOTICES.txt", "utf8").split(/\r?\n/);
  const header = lines.indexOf("Package   Version   Licence (tab-separated)");
  const end = lines.indexOf("", header + 1);
  if (header < 0 || end <= header + 1) throw new Error("notices");

  const rows = lines.slice(header + 1, end);
  const names = new Set();
  const sections = [];
  for (const row of rows) {
    const fields = row.split("\t");
    if (fields.length !== 3 || fields.some(field => !field.trim() || field !== field.trim())) {
      throw new Error("notices");
    }
    const [name, version] = fields;
    names.add(name);
    sections.push(`----- ${name}@${version} -----`);
  }
  const headings = lines.slice(end + 1).filter(line => /^----- \S+@\S+ -----$/.test(line));
  if (headings.length !== rows.length || sections.some((section, i) => headings[i] !== section)) {
    throw new Error("notices");
  }
  return { names, count: rows.length };
}

function audit(names) {
  const result = spawnSync("bun", ["--no-env-file", "audit", "--production", "--json"], {
    encoding: "utf8", env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
  });
  if (result.error || result.signal) throw new Error("command");
  const reply = JSON.parse(result.stdout);
  if (!reply || typeof reply !== "object" || Array.isArray(reply) || !Object.keys(reply).length) {
    throw new Error("reply");
  }

  const lines = [];
  let count = 0;
  for (const [name, entries] of Object.entries(reply)) {
    if (!Array.isArray(entries)) throw new Error("reply");
    const offending = [];
    for (const entry of entries) {
      if (!["info", "low", "moderate", "high", "critical"].includes(entry?.severity)) {
        throw new Error("reply");
      }
      if (names.has(name) && (entry.severity === "high" || entry.severity === "critical")) {
        const { id } = entry;
        if (!(Number.isSafeInteger(id) || (typeof id === "string" && /^[a-zA-Z0-9._-]+$/.test(id)))) {
          throw new Error("reply");
        }
        offending.push(`${id} ${entry.severity}`);
      }
    }
    if (offending.length) {
      lines.push(`${name} ${offending.join(" ")}`);
      count += offending.length;
    }
  }
  return { lines, count };
}

let reason = "notices";
try {
  const packages = bundledPackages();
  reason = "reply";
  const advisories = audit(packages.names);
  for (const line of advisories.lines) console.log(line);
  const status = advisories.count ? "FAIL" : "PASS";
  console.log(`AUDIT_SHIPPED packages=${packages.count} advisories=${advisories.count} status=${status}`);
  process.exitCode = advisories.count ? 1 : 0;
} catch (error) {
  if (error.message === "command") reason = "command";
  console.log(`AUDIT_SHIPPED status=FAIL reason=${reason}`);
  process.exitCode = 1;
}
