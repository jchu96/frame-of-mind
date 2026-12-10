import { expect, it } from "vitest";
import { analysisOutcomeSchema } from "../src/domain/analysis-outcome.js";

const legacy = {
  schemaVersion:2, runId:"set-aside", status:"complete", failures:[],
  candidates:{indexed:3, selected:1, accepted:1, validated:1, failed:0, rejected:0, outOfRange:2, omittedByLimit:0},
};
const entry = {ordinal:1, code:"window_outside_recording", start:"00:01:00", end:"00:01:05"};
const outcome = {...legacy, status:"partial", setAside:[entry, {...entry, ordinal:3}]};

it("requires a record for each out-of-range candidate when setAside is present", () => {
  expect(analysisOutcomeSchema.safeParse({...outcome, setAside:[entry]}).success).toBe(false);
});

it("refuses repeated and out-of-bounds first-pass ordinals", () => {
  for (const ordinal of [1, 4]) {
    expect(analysisOutcomeSchema.safeParse({...outcome, setAside:[entry, {...entry, ordinal}]}).success).toBe(false);
  }
});

it("requires partial coverage for recorded past-end moments", () => {
  expect(analysisOutcomeSchema.safeParse({...outcome, status:"complete"}).success).toBe(false);
  expect(analysisOutcomeSchema.parse(outcome)).toEqual(outcome);
});

it("reads earlier outcomes with only an out-of-range count", () => {
  expect(analysisOutcomeSchema.parse(legacy)).toEqual(legacy);
});
