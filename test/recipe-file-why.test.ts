import { Command } from "commander";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { runCli } from "../src/cli-contract.js";
import { program } from "../src/cli-main.js";
import { loadRecipe } from "../src/recipes/index.js";

const marker = "private-marker";
const common = { id: "made-up", label: "One", description: "Two" };
const instruction = { ...common, indexInstruction: "Find.", interrogationInstruction: "Check." };
const exemplar = { verdict: "accepted", candidate: "One.", reason: "Seen." };
const charter = {
  stance: "Watch.", allowedQuestions: ["Which?"], acceptance: "Visible.", labelVocabulary: ["Step"],
  exemplars: [exemplar], rejection: "Hidden.", boundaries: "Stay.",
};
const largeCharter = {
  ...charter, stance: "s".repeat(500), acceptance: "a".repeat(1000), rejection: "r".repeat(1000),
  boundaries: "b".repeat(1000), labelVocabulary: Array(12).fill("v".repeat(80)),
  exemplars: Array(2).fill({ ...exemplar, candidate: "c".repeat(500), reason: "e".repeat(500) }),
  phaseFocus: { interrogation: "i".repeat(1500) },
};

let directory: string;
beforeAll(async () => { directory = await mkdtemp(join(tmpdir(), "recipe-file-")); });
afterAll(async () => { await rm(directory, { recursive: true, force: true }); });

async function analyze(file: string, json: boolean) {
  const root = new Command().addCommand(program.commands.find(command => command.name() === "analyze")!);
  const previousExit = process.exitCode;
  const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  try {
    process.exitCode = 0;
    await runCli(root, ["analyze", "--source", "none", "--video", "clip.mp4", "--recipe-file", file,
      "--dry-run", ...(json ? ["--json"] : [])]);
    return {
      status: process.exitCode,
      stdout: stdout.mock.calls.map(([chunk]) => chunk).join(""),
      stderr: stderr.mock.calls.map(([chunk]) => chunk).join(""),
    };
  } finally {
    process.exitCode = previousExit;
    stdout.mockRestore();
    stderr.mockRestore();
  }
}

type Refusal = {
  input: unknown;
  expected: { field: string; cause: string; limit?: number; actual?: number; otherIssues?: number };
  sentence: string;
};
const refusals: Refusal[] = [
  { input: marker, expected: { field: "file", cause: "not-json" }, sentence: "file is not JSON" },
  { input: [], expected: { field: "file", cause: "wrong-type" }, sentence: "file has the wrong type" },
  { input: { ...instruction, description: 5, label: undefined },
    expected: { field: "label", cause: "missing", otherIssues: 1 }, sentence: "label is missing" },
  { input: { ...common, charter: { ...charter, exemplars: [exemplar, { ...exemplar, reason: 7 }] } },
    expected: { field: "charter.exemplars[1].reason", cause: "wrong-type" }, sentence: "charter.exemplars[1].reason has the wrong type" },
  { input: { ...instruction, indexInstruction: "a".repeat(8001) },
    expected: { field: "indexInstruction", cause: "too-long", limit: 8000, actual: 8001 },
    sentence: "indexInstruction is too long (8001, limit 8000)" },
  { input: { ...instruction, searchQueries: [""] },
    expected: { field: "searchQueries[0]", cause: "too-short", limit: 1, actual: 0 },
    sentence: "searchQueries[0] is too short (0, limit 1)" },
  { input: { ...instruction, searchQueries: ["   "] },
    expected: { field: "searchQueries[0]", cause: "too-short", limit: 1, actual: 0 },
    sentence: "searchQueries[0] is too short (0, limit 1)" },
  { input: { ...common, charter: { ...charter, allowedQuestions: Array(5).fill("?") } },
    expected: { field: "charter.allowedQuestions", cause: "too-many", limit: 4, actual: 5 },
    sentence: "charter.allowedQuestions has too many items (5, limit 4)" },
  { input: { ...common, charter: { ...charter, exemplars: [] } },
    expected: { field: "charter.exemplars", cause: "too-few", limit: 1, actual: 0 },
    sentence: "charter.exemplars has too few items (0, limit 1)" },
  { input: { ...instruction, id: marker + "!" }, expected: { field: "id", cause: "not-allowed-value" },
    sentence: "id has a value outside the allowed set or format" },
  { input: { ...common, id: marker, charter: { ...charter, exemplars: [{ ...exemplar, verdict: marker }] }, [marker]: marker },
    expected: { field: "charter.exemplars[0].verdict", cause: "not-allowed-value", otherIssues: 1 },
    sentence: "charter.exemplars[0].verdict has a value outside the allowed set or format" },
  { input: { ...instruction, id: marker, [marker]: marker }, expected: { field: "file", cause: "unknown-field" },
    sentence: "file contains an unrecognized field" },
  { input: { ...common, charter: { ...charter, [marker]: marker } },
    expected: { field: "charter", cause: "unknown-field" }, sentence: "charter contains an unrecognized field" },
  { input: { ...instruction, twelveLabsSegments: [{ id: "part", description: "One.", fields: [{}] }] },
    expected: { field: "twelveLabsSegments[0].fields[0]", cause: "invalid" },
    sentence: "twelveLabsSegments[0].fields[0] is invalid" },
  { input: { ...common, id: marker, charter: largeCharter },
    expected: { field: "charter", cause: "too-long", actual: 8233, limit: 8000 },
    sentence: "charter is too long (8233, limit 8000)" },
];

it.each(refusals)("explains $expected.cause at $expected.field", async ({ input, expected, sentence }) => {
  const path = join(directory, "bad.json");
  await writeFile(path, typeof input === "string" ? input : JSON.stringify(input));
  const plain = await analyze(path, false);
  const machine = await analyze(path, true);
  expect([plain.status, machine.status]).toEqual([2, 2]);
  expect(JSON.parse(machine.stdout)).toEqual({ schemaVersion: 1, error: {
    code: "USAGE", message: "Invalid command arguments.",
    details: { reason: "invalid-recipe-file", phase: "prepare", sent: false, otherIssues: 0, ...expected },
  } });
  expect(machine.stdout + machine.stderr + plain.stdout + plain.stderr).not.toContain(marker);
  expect(machine.stderr).toBe("");
  expect(plain.stdout).toBe("");
  expect(plain.stderr).toBe(`frameofmind: Recipe file is invalid: ${sentence}.\n`);
});

it("reports a missing recipe file as NOT_FOUND", async () => {
  const result = await analyze(join(directory, "absent.json"), true);
  expect(result.status).toBe(20);
  expect(JSON.parse(result.stdout).error.code).toBe("NOT_FOUND");
});

const compiled = {
  ...common, charter, revision: "r1",
  indexInstruction: [
    "Stance: Watch.", "This recipe answers only these questions: Which?",
    "Find every moment that could plausibly qualify: Visible. Treat acceptance loosely at this stage; final acceptance happens during interrogation.",
    "Use detail labels such as Step.", "Accepted example — candidate: One. Why: Seen.",
    "Reject only clear misses: Hidden.", "Boundaries: Stay.",
  ].join("\n"),
  interrogationInstruction: [
    "Stance: Watch.", "This recipe answers only these questions: Which?",
    "Accept the candidate only when it satisfies: Visible.", "Use detail labels from this vocabulary: Step.",
    "Accepted example — candidate: One. Why: Seen.", "Reject strictly: Hidden.", "Boundaries: Stay.",
  ].join("\n"),
};
it.each([
  { input: instruction, recipe: instruction, sha256: "7d29c2b6bce776195da55d78fb54d60fa90b80f2fa53f8546f83cdf7cc4ba384", revision: "content-addressed" },
  { input: { ...common, charter, revision: "r1" }, recipe: compiled, sha256: "0730554bad9a0af391691c66711736caf15152ee3e71f268b6262d6c413fa32b", revision: "r1" },
])("preserves the base recipe and digest for revision $revision", async ({ input, recipe, sha256, revision }) => {
  const path = join(directory, "valid.json");
  await writeFile(path, JSON.stringify(input));
  expect(await loadRecipe("ignored", path)).toEqual({ recipe, custom: true, sha256, revision });
});
