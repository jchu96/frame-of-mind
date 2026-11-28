import { claimSchema } from "./proposal-edges.js";
import { boundSchema } from "./source-bound.js";
import { z } from "zod";
import { mediaClockSchema, rateSchema, timecodeSpecSchema } from "./media-clock.js";
const whole = z.string().regex(/^(0|[1-9]\d*)$/);
const seconds = z.string().regex(/^(0|[1-9]\d*)\.\d{3}$/);
const approximate = z.strictObject({
  clock: mediaClockSchema, seconds, precisionMs: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), origin: z.literal("model"),
});
const exactCommon = { clock: mediaClockSchema, seconds: seconds.optional(), secondsDerived: z.literal(true), secondsUnavailable: z.string().min(1).optional(), origin: z.literal("declared"), ticks: whole.optional(), ticksUnavailable: z.string().min(1).optional() };
const exact = z.union([
  z.strictObject({ ...exactCommon, frames: whole, rate: rateSchema, timecode: z.string().min(1), dropFrame: z.boolean() })
    .superRefine(({ rate, dropFrame, origin }, ctx) => {
      const spec = timecodeSpecSchema.safeParse({ rate, dropFrame, rateOrigin: origin });
      if (!spec.success) {
        for (const issue of spec.error.issues) ctx.addIssue({ code: "custom", message: issue.message });
      }
    }),
  z.strictObject({ ...exactCommon, milliseconds: whole, rateBasis: z.literal("whole-millisecond source; no declared video rate") }),
]).refine(v => (v.ticks !== undefined) !== (v.ticksUnavailable !== undefined), "Ticks must be exact or explicitly unavailable.")
  .refine(v => (v.seconds !== undefined) !== (v.secondsUnavailable !== undefined), "Derived seconds must be present or explicitly unavailable.");
export const timesV2Schema = z.strictObject({
  schemaVersion: z.literal(2), kind: z.literal("frame-of-mind.times"), fileClock: z.enum(["source", "reel"]),
  exactTimeCapability: z.enum(["declared video rate: frames, timecode with explicit drop-frame, ticks when whole, derived seconds when a whole millisecond exists", "no declared video rate: whole milliseconds, seconds and ticks; no frames or timecode", "legacy millisecond offset: milliseconds, seconds and ticks; no exact video-frame boundary"]),
  timeline: z.strictObject({ offset: exact }).optional(),
  entries: z.array(z.strictObject({ pointer: z.string().startsWith("/"), exactTime:boundSchema.optional(), time: approximate, timeline: approximate.optional() })),
});

const fileClock = z.enum(["source", "reel"]);
export const snapEvidenceSchema = z.strictObject({
  basis: z.enum(["sound-alone", "sound-and-word", "word-alone", "none"]),
  text: z.enum(["sound alone", "sound alone, noisy", "sound alone, word disagrees", "sound agrees with word", "word alone, sound disagrees",
    "word alone, no sound boundary", "no sound boundary, no usable word", "ambiguous", "unavailable"]),
  precisionMs: z.int().positive().nullable(), wordPass: z.int().positive().nullable(),
  wordState: z.enum(["absent", "ineligible", "agrees", "disagrees", "sound-missing"]),
  wordClaim: claimSchema.optional(),
}).superRefine((e, ctx) => {
  if (e.basis === "word-alone") {
    const claim = e.wordClaim;
    if (!claim || claim.basis !== "word" || claim.pass !== e.wordPass || e.precisionMs === null ||
        e.precisionMs < claim.precisionMs || (e.wordState !== "disagrees" && e.wordState !== "sound-missing")) {
      ctx.addIssue({code:"custom", message:"Word placement must preserve the attributed pass and its precision."});
    }
  } else if (e.text === "sound alone, word disagrees") {
    if (e.basis !== "sound-alone" || e.wordState !== "disagrees" || !e.wordClaim ||
        e.wordClaim.basis !== "word" || e.wordClaim.pass !== e.wordPass || e.precisionMs === null) {
      ctx.addIssue({code:"custom", message:"Clean disagreement must identify the word and keep the sound measurement."});
    }
  } else if (e.wordClaim || (e.basis === "none") !== (e.precisionMs === null) ||
      (e.basis === "sound-and-word" && (e.wordState !== "agrees" || e.wordPass === null))) {
    ctx.addIssue({code:"custom", message:"Snap evidence disagrees with the source of the position."});
  }
});
export type SnapEvidence = z.infer<typeof snapEvidenceSchema>;
const evidence = snapEvidenceSchema.optional();
const measured = approximate.extend({ gridMs: z.literal(10), precisionMs: z.int().positive(), origin: z.literal("audio-envelope") });
const naturalMs = z.number().int().nonnegative();
const alternativesMs = z.array(naturalMs).refine(xs => xs.every((x, i) => i === 0 || xs[i - 1]! < x));
const acousticAlternatives = z.array(boundSchema.refine(b => b.origin === "snap" && [50, 200, 300].includes(b.precisionMs)));
const frameReference = z.strictObject({
  clock: z.literal("timeline"), frames: whole, rate: rateSchema, dropFrame: z.boolean(),
  timecode: z.string().min(1), basis: z.enum(["onset", "last-speech-ms"]),
});
const snap = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("snapped"), evidence, exactTime:boundSchema.optional(), exactAlternatives:acousticAlternatives.optional(), target: measured.extend({ clock: fileClock, seconds: seconds.endsWith("0") }),
    timeline: measured.extend({ clock: z.literal("timeline") }).optional(), shiftMs: z.number().int(),
    floorDbfs: z.number().optional(), speechAboveFloorDb: z.number().optional(), noisy: z.boolean().optional(),
    gapMs: naturalMs, gapLowerBound: z.literal(true).optional(), alternativesMs, frameReference: frameReference.optional() }),
  z.strictObject({ status: z.literal("no-boundary"), evidence, exactAlternatives:acousticAlternatives.optional(), alternativesMs }),
  z.strictObject({ status: z.literal("ambiguous"), evidence, exactAlternatives:acousticAlternatives.optional(), alternativesMs: alternativesMs.refine(xs => xs.length > 0) }),
  z.strictObject({ status: z.literal("word-preferred"), evidence: snapEvidenceSchema, alternativesMs: alternativesMs.refine(xs => xs.length > 0),
    exactAlternatives: acousticAlternatives.optional(), floorDbfs: z.number().optional(),
    speechAboveFloorDb: z.number().optional(), noisy: z.boolean().optional() }),
  z.strictObject({ status: z.literal("unavailable"), evidence }),
]);
export type StoredSnap = z.infer<typeof snap>;
const model = approximate.extend({ precisionMs: z.literal(1000) });
const entry = z.strictObject({ pointer: z.string(), exactTime:boundSchema.optional(), time: model.extend({ clock: fileClock, seconds: seconds.endsWith(".000") }),
  timeline: model.extend({ clock: z.literal("timeline") }).optional() });
const timesV3Schema = timesV2Schema.extend({
  schemaVersion: z.literal(3),
  snapSettings: z.strictObject({ method: z.literal("audio-envelope"), gapMs: naturalMs.min(80).max(2000), windowMs: naturalMs.min(250).max(3000) }),
  entries: z.array(z.union([
    entry.extend({ pointer: z.string().regex(/^\/items\/(0|[1-9]\d*)\/candidate\/(start|end)$/), snap }),
    entry.extend({ pointer: z.string().regex(/^\/items\/(0|[1-9]\d*)\/result\/evidence\/timestamp$/) }),
  ])),
}).superRefine((run, ctx) => {
  for (const [i, e] of run.entries.entries()) {
    const measured = "snap" in e && e.snap.status === "snapped" ? e.snap : undefined;
    const evidence = "snap" in e ? e.snap.evidence : undefined;
    if ("snap" in e && evidence) {
      const measuredBasis = evidence.basis === "sound-alone" || evidence.basis === "sound-and-word";
      // Also read historical clean agreements widened to the old per-edge floor.
      const agreedFloor = measured?.noisy ? 300 : e.pointer.endsWith("/start") ? 100 : 150;
      if (measuredBasis !== !!measured ||
          (e.snap.status === "word-preferred" && (evidence.basis !== "word-alone" || evidence.wordState !== "disagrees")) ||
          (measured?.noisy && evidence.text === "sound alone, word disagrees") ||
          (measured && evidence.basis === "sound-and-word" && measured.target.precisionMs < agreedFloor &&
            (measured.noisy || measured.target.precisionMs !== 50)) ||
          (measured?.exactTime && measured.exactTime.precisionMs !== measured.target.precisionMs)) {
        ctx.addIssue({code:"custom", path:["entries", i, "snap"], message:"Evidence disagrees with the measured edge."});
      }
    }
    if (e.time.clock !== run.fileClock || !!e.timeline !== !!run.timeline ||
        (measured && (measured.target.clock !== run.fileClock || !!measured.timeline !== !!run.timeline ||
          (measured.timeline && measured.timeline.precisionMs !== measured.target.precisionMs) ||
          (measured.evidence?.basis !== "sound-and-word" && ![50, 200, 300].includes(measured.target.precisionMs)) ||
          (measured.evidence && measured.evidence.precisionMs !== measured.target.precisionMs) ||
          measured.gapMs < run.snapSettings.gapMs || Math.abs(measured.shiftMs) > run.snapSettings.windowMs))) {
      ctx.addIssue({ code: "custom", path: ["entries", i], message: "Reading disagrees with run clock or snap settings." });
    }
    const ref = measured?.frameReference;
    const needsFrame = !!measured && !!run.timeline && !run.exactTimeCapability.startsWith("no declared");
    if (!!ref !== needsFrame) ctx.addIssue({ code: "custom", path: ["entries", i], message: "Frame reference disagrees with run capability." });
    const offset = run.timeline?.offset;
    if (ref && offset && "frames" in offset && (offset.rate.num !== ref.rate.num || offset.rate.den !== ref.rate.den || offset.dropFrame !== ref.dropFrame)) {
      ctx.addIssue({ code: "custom", path: ["entries", i], message: "Frame reference disagrees with declared sequence rate." });
    }
    if (ref && (!run.timeline || run.exactTimeCapability.startsWith("no declared") ||
        ref.basis !== (e.pointer.endsWith("/start") ? "onset" : "last-speech-ms") ||
        !timecodeSpecSchema.safeParse({ rate: ref.rate, dropFrame: ref.dropFrame, rateOrigin: "declared" }).success)) {
      ctx.addIssue({ code: "custom", path: ["entries", i], message: "Invalid containing-frame reference." });
    }
  }
});
export const timesSchema = z.discriminatedUnion("schemaVersion", [timesV2Schema, timesV3Schema]);
export type TimesArtifact = z.infer<typeof timesSchema>;
