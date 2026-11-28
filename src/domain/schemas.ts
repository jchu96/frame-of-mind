import { claimTextLimits } from "./candidates.js";
import { engineRunFields } from "./engine-receipts.js";
import { engineItemsSchema, enginePlanSchema } from "./engine-plan.js";
import { itemProvenance, proposalEdgesSchema } from "./proposal-edges.js";
import { rangeFields } from "./range-fields.js";
import { boundSchema, boundIndex, boundRate, exactSpanSchema, humanTime } from "./source-bound.js";
import { sameRate } from "./media-clock.js";
import { tokenUsageSchema } from "./token-usage.js";
import { THINKING_LEVELS } from "./types.js";
import { canonicalLanguageTag } from "./transcript-language.js";
import { runClockSchema } from "./clock.js";
import { z } from "zod";
import { isCanonicalTimestamp, timestampToSeconds } from "../lib/time.js";

function isSafeEvidenceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && !url.username
      && !url.password
      && !url.search
      && !url.hash;
  } catch {
    return false;
  }
}

export const contextProviderSchema = z.enum(["bluedot", "granola", "file"]);
export const importanceSchema = z.enum(["high", "medium", "low"]);
export const runIdSchema = z.string()
  .min(1)
  .max(240)
  .regex(/^[a-zA-Z0-9._:-]+$/, "run ID contains characters that are unsafe in routes");

/**
 * Operator-supplied human label for a run (`--label`), so run folders named by
 * hashes can be told apart. One line of printable text.
 */
export const runLabelSchema = z.string().min(1).max(200).refine(
  (value) => value.trim() === value && !/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/.test(value),
  "run label must be one trimmed line without control characters or line separators",
);

export const timestampSchema = z.string().max(32).refine(
  isCanonicalTimestamp,
  "timestamp must use HH:MM:SS with valid minute and second fields",
);

export const indexedMomentSchema = z.object({
  start: timestampSchema,
  end: timestampSchema,
  speaker: z.string().max(240).optional(),
  surface: z.string().max(claimTextLimits.surface).optional(),
  summary: z.string().min(1).max(claimTextLimits.reason),
  kind: z.string().min(1).max(claimTextLimits.label),
  importance: importanceSchema,
}).strict().superRefine((value, context) => {
  if (!isCanonicalTimestamp(value.start) || !isCanonicalTimestamp(value.end)) return;
  if (timestampToSeconds(value.end) <= timestampToSeconds(value.start)) {
    context.addIssue({
      code: "custom",
      message: "end timestamp must be after start timestamp",
      path: ["end"],
    });
  }
});

export const analysisDetailSchema = z.object({
  accepted: z.boolean(),
  kind: z.string().min(1).max(120),
  title: z.string().min(1).max(500),
  summary: z.string().min(1).max(20_000),
  details: z.array(z.object({
    label: z.string().min(1).max(240),
    value: z.string().max(20_000),
  }).strict()).max(100).optional(),
  where: z.object({
    appUrl: z.string().url().max(2_048).refine(
      isSafeEvidenceUrl,
      "app URL must use HTTPS without credentials, query parameters, or fragments",
    ).describe(
      "Optional exact HTTPS URL visibly readable in the browser address bar. " +
        "It must not contain credentials, query parameters, or fragments. " +
        "Omit this property unless the complete compliant URL is visible.",
    ).optional(),
    step: z.string().max(2_000).optional(),
    surface: z.string().max(2_000).optional(),
  }).strict().optional(),
  evidence: z.object({
    timestamp: timestampSchema.optional(),
    verbatimUiText: z.string().max(20_000).optional(),
    reporterQuote: z.string().max(20_000).optional(),
    speaker: z.string().max(240).optional(),
  }).strict().optional(),
  steps: z.array(z.string().max(5_000)).max(100).optional(),
  importance: importanceSchema.optional(),
  confidenceNotes: z.string().max(10_000).optional(),
}).strict();

export const placedDetailSchema = analysisDetailSchema.extend({
  placement:z.strictObject({start:z.int().nonnegative(),end:z.int().positive()}).nullable(),
});

const analysisItemSchema = z.object({
  stillTimes: z.array(timestampSchema).max(3).optional(),
  screenTextNotFromStill: z.literal(true).optional(),
  candidate: indexedMomentSchema,
  result: analysisDetailSchema,
  screenshot: z.string().regex(/^[a-zA-Z0-9._-]+$/).max(255).optional(),
}).strict().superRefine(({ candidate, result }, context) => {
  const evidence = result.evidence?.timestamp;
  if (!evidence
    || !isCanonicalTimestamp(candidate.start)
    || !isCanonicalTimestamp(candidate.end)
    || !isCanonicalTimestamp(evidence)) return;
  const seconds = timestampToSeconds(evidence);
  if (seconds < timestampToSeconds(candidate.start) || seconds > timestampToSeconds(candidate.end)) {
    context.addIssue({
      code: "custom",
      message: "evidence timestamp must fall inside the candidate range",
      path: ["result", "evidence", "timestamp"],
    });
  }
});

export const analysisRunSchema = z.object({
  schemaVersion: z.literal(2),
  runId: runIdSchema,
  recipe: z.object({
    id: z.string().min(1).max(120),
    label: z.string().min(1).max(240),
  }).strict(),
  meeting: z.object({
    id: z.string().min(1).max(500),
    provider: contextProviderSchema,
    title: z.string().max(2_000).optional(),
    createdAt: z.string().max(120).optional(),
    sourceUrl: z.string().max(2_048).optional(),
  }).strict(),
  model: z.string().min(1).max(240),
  matchNotes: z.string().max(20_000),
  items: z.array(analysisItemSchema).max(1_000),
}).strict();

export const analysisRunV3Schema = z.object({
  schemaVersion: z.literal(3),
  runId: runIdSchema,
  recipe: z.object({
    id: z.string().min(1).max(120),
    label: z.string().min(1).max(240),
  }).strict(),
  context: z.object({
    mode: z.literal("none"),
  }).strict(),
  model: z.string().min(1).max(240),
  matchNotes: z.string().max(20_000),
  items: z.array(analysisItemSchema).max(1_000),
}).strict();

const exactEvidence = analysisDetailSchema.shape.evidence.unwrap().extend({exactTime: boundSchema.optional()}).refine(
  e => (e.timestamp === undefined) === (e.exactTime === undefined) && (!e.exactTime || humanTime(e.exactTime) === e.timestamp),
  "Evidence needs its exact time and matching text together.");
const exactCandidate = z.strictObject({...indexedMomentSchema.shape, exactSpan: exactSpanSchema, proposalEdges: proposalEdgesSchema.optional()}).refine(
  c => c.start === humanTime(c.exactSpan.start) && c.end === humanTime(c.exactSpan.endExclusive),
  "Printed times must describe the exact span.");
const exactItem = z.strictObject({...analysisItemSchema.shape, ...itemProvenance, candidate:exactCandidate,
  result:analysisDetailSchema.extend({evidence:exactEvidence.optional(),confidenceNotes:z.string().max(10120).optional()}), exactStillTimes:z.array(boundSchema).max(3).optional(),
  screenshotExactTime:boundSchema.optional(),
}).superRefine((item, ctx) => {
  const {start, endExclusive} = item.candidate.exactSpan;
  const bounds = [...item.exactStillTimes ?? [], item.result.evidence?.exactTime, item.screenshotExactTime];
  for (const bound of bounds) {
    if (bound && (bound.unit !== start.unit || !sameRate(boundRate(start), boundRate(bound))
      || boundIndex(bound) < boundIndex(start) || boundIndex(bound) >= boundIndex(endExclusive))) {
      ctx.addIssue({code:"custom", message:"Evidence and images must be within the exact candidate span."});
    }
  }
  if (item.stillTimes?.length !== item.exactStillTimes?.length
    || item.exactStillTimes?.some((b,i) => humanTime(b) !== item.stillTimes?.[i])
    || Boolean(item.screenshot) !== Boolean(item.screenshotExactTime)) {
    ctx.addIssue({code:"custom", message:"Image times must have matching exact positions."});
  }
});
export const analysisRunV4Schema = analysisRunSchema.extend({schemaVersion:z.literal(4), items:z.array(exactItem).max(1000)});
export const analysisRunV5Schema = analysisRunV3Schema.extend({schemaVersion:z.literal(5), items:z.array(exactItem).max(1000)});
export const versionedAnalysisRunSchema = z.discriminatedUnion("schemaVersion", [
  analysisRunSchema, analysisRunV3Schema, analysisRunV4Schema, analysisRunV5Schema,
]);

export const utcDateTimeSchema = z.string().datetime({ offset: false });

const transcriptSpanSchema = z.object({ start: z.number().nonnegative(), end: z.number().nonnegative() }).strict();
const derivedTranscriptProvenanceSchema = z.object({
  // 0.6.4 wrote these optional fields. They are read only when importing legacy manifests.
  rechecks: z.array(transcriptSpanSchema.extend({
    measuredSeconds: z.number().nonnegative(),
    status: z.enum(["linesAdded", "noNewLines", "failed", "skipped"]),
    addedLines: z.number().int().nonnegative(),
    addedSpans: z.array(transcriptSpanSchema).optional(),
  })).optional(),
  belowCutoff: z.object({ stretches: z.number().int().nonnegative(), seconds: z.number().nonnegative() }).strict().optional(),
  requestedLanguage: z.string().refine(tag => canonicalLanguageTag(tag) !== undefined).optional(),
  origin: z.literal("gemini-audio"),
  model: z.string().min(1).max(240),
  sha256: z.string().regex(/^[a-fA-F0-9]{64}$/),
}).strict();

const runNotesProvenanceSchema = z.array(z.object({
  name: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().min(0).max(64 * 1024),
}).strict()).max(8);

const promptProvenanceSchema = z.object({
  indexPrefixSha256: z.string().regex(/^[a-f0-9]{64}$/),
  interrogationPrefixSha256: z.string().regex(/^[a-f0-9]{64}$/),
  modelRouting: z.object({
    requestedModel: z.string().min(1).max(240),
    reason: z.enum([
      "operator-selected",
      "default-flash",
      "environment-or-dependency-override",
    ]),
  }).strict(),
}).strict();

function checkRecordingClock(value: {recordingMimeType: string; sourceRange?: {unit: string}}, context: z.RefinementCtx) {
  if (value.recordingMimeType.startsWith("audio/") && value.sourceRange?.unit !== "samples") {
    context.addIssue({code: "custom", path: ["sourceRange"], message: "An audio recording requires a native sample clock."});
  }
}

export const runManifestSchema = z.object({
  ...rangeFields.shape,
  ...engineRunFields,
  enginePlan:enginePlanSchema.optional(), engineItems:engineItemsSchema.optional(),
  schemaVersion: z.literal(2),
  toolVersion: z.string().min(1).max(120),
  promptRevision: z.string().min(1).max(120),
  runId: runIdSchema,
  startedAt: utcDateTimeSchema,
  completedAt: utcDateTimeSchema,
  meetingId: z.string().min(1).max(500),
  recipe: z.object({
    id: z.string().min(1).max(120),
    label: z.string().min(1).max(240),
    custom: z.boolean(),
    revision: z.string().min(1).max(120),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  }).strict(),
  model: z.string().min(1).max(240),
  thinkingLevel: z.enum(THINKING_LEVELS).optional(),
  tokenUsage: tokenUsageSchema.optional(),
  recordingSha256: z.string().regex(/^[a-fA-F0-9]{64}$/),
  transcriptSha256: z.string().regex(/^[a-fA-F0-9]{64}$/),
  analysisSha256: z.string().regex(/^[a-f0-9]{64}$/),
  recordingMimeType: z.string().min(1).max(240).refine(
    (value) => /^(audio|video)\//.test(value),
    "recording MIME type must be audio or video",
  ),
  contextProvider: contextProviderSchema,
  contextTransport: z.enum(["mcp", "api", "file"]),
  mediaSource: z.enum(["bluedot-mcp", "signed-url", "local-file"]),
  transcriptAlignment: z.object({
    offsetSeconds: z.number().finite(),
    method: z.enum(["explicit", "model", "none"]),
    confidence: z.enum(["high", "medium", "low", "none"]),
    rationale: z.string().max(10_000).optional(),
  }).strict(),
  remoteFile: z.object({
    name: z.string().max(1_000).optional(),
    expirationTime: z.string().max(120).optional(),
    deleted: z.boolean(),
  }).strict().optional(),
  analysis: z.object({
    focus: z.string().max(10_000).optional(),
    maxIncidents: z.number().int().min(1).max(1_000),
    selection: z.literal("best-importance").optional(),
    indexFps: z.number().positive().max(60),
    indexResolution: z.literal("low"),
    interrogationResolution: z.literal("medium"),
  }).strict(),
  runNotes: runNotesProvenanceSchema.optional(),
  derivedTranscript: derivedTranscriptProvenanceSchema.optional(),
  promptProvenance: promptProvenanceSchema.optional(),
  clock: runClockSchema.optional(),
  label: runLabelSchema.optional(),
  artifacts: z.array(z.string().regex(/^[a-zA-Z0-9._-]+$/).max(255)).max(1_100),
}).strict().superRefine(checkRecordingClock).superRefine((value, context) => {
  if (Date.parse(value.completedAt) < Date.parse(value.startedAt)) {
    context.addIssue({
      code: "custom",
      message: "completedAt must not be before startedAt",
      path: ["completedAt"],
    });
  }
  if (value.derivedTranscript) {
    if (value.transcriptSha256.toLowerCase() !== value.derivedTranscript.sha256.toLowerCase()) {
      context.addIssue({
        code: "custom",
        message: "a derived-transcript run must record the derived transcript digest as transcriptSha256",
        path: ["transcriptSha256"],
      });
    }
    if (
      value.transcriptAlignment.offsetSeconds !== 0
      || value.transcriptAlignment.method !== "explicit"
    ) {
      context.addIssue({
        code: "custom",
        message: "a derived transcript is aligned at explicit offset 0 by construction",
        path: ["transcriptAlignment"],
      });
    }
  }
});

export const runManifestV3Schema = z.object({
  ...rangeFields.shape,
  ...engineRunFields,
  enginePlan:enginePlanSchema.optional(), engineItems:engineItemsSchema.optional(),
  schemaVersion: z.literal(3),
  toolVersion: z.string().min(1).max(120),
  promptRevision: z.string().min(1).max(120),
  runId: runIdSchema,
  startedAt: utcDateTimeSchema,
  completedAt: utcDateTimeSchema,
  context: z.object({
    mode: z.literal("none"),
  }).strict(),
  recipe: z.object({
    id: z.string().min(1).max(120),
    label: z.string().min(1).max(240),
    custom: z.boolean(),
    revision: z.string().min(1).max(120),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  }).strict(),
  model: z.string().min(1).max(240),
  thinkingLevel: z.enum(THINKING_LEVELS).optional(),
  tokenUsage: tokenUsageSchema.optional(),
  recordingSha256: z.string().regex(/^[a-fA-F0-9]{64}$/),
  analysisSha256: z.string().regex(/^[a-f0-9]{64}$/),
  recordingMimeType: z.string().min(1).max(240).refine(
    (value) => /^(audio|video)\//.test(value),
    "recording MIME type must be audio or video",
  ),
  mediaSource: z.literal("local-file"),
  remoteFile: z.object({
    name: z.string().max(1_000).optional(),
    expirationTime: z.string().max(120).optional(),
    deleted: z.boolean(),
  }).strict().optional(),
  analysis: z.object({
    focus: z.string().max(10_000).optional(),
    maxIncidents: z.number().int().min(1).max(1_000),
    selection: z.literal("best-importance").optional(),
    indexFps: z.number().positive().max(60),
    indexResolution: z.literal("low"),
    interrogationResolution: z.literal("medium"),
  }).strict(),
  runNotes: runNotesProvenanceSchema.optional(),
  derivedTranscript: derivedTranscriptProvenanceSchema.optional(),
  promptProvenance: promptProvenanceSchema.optional(),
  clock: runClockSchema.optional(),
  label: runLabelSchema.optional(),
  artifacts: z.array(
    z.string().regex(/^[a-zA-Z0-9._-]+$/).max(255),
  ).max(1_100),
}).strict().superRefine(checkRecordingClock).superRefine((value, context) => {
  if (Date.parse(value.completedAt) < Date.parse(value.startedAt)) {
    context.addIssue({
      code: "custom",
      message: "completedAt must not be before startedAt",
      path: ["completedAt"],
    });
  }
});

const legacyMeetingPair = z.strictObject({analysis:analysisRunSchema, manifest:runManifestSchema});
const exactMeetingPair = z.strictObject({analysis:analysisRunV4Schema, manifest:runManifestSchema});
function checkMeetingPair({analysis,manifest}: z.infer<typeof legacyMeetingPair> | z.infer<typeof exactMeetingPair>, context:z.RefinementCtx) {
  if (analysis.runId !== manifest.runId) {
    context.addIssue({
      code: "custom",
      message: "analysis run ID does not match manifest run ID",
      path: ["manifest", "runId"],
    });
  }
  if (analysis.meeting.id !== manifest.meetingId) {
    context.addIssue({
      code: "custom",
      message: "analysis meeting ID does not match manifest meeting ID",
      path: ["manifest", "meetingId"],
    });
  }
  if (analysis.recipe.id !== manifest.recipe.id) {
    context.addIssue({
      code: "custom",
      message: "analysis recipe does not match manifest recipe",
      path: ["manifest", "recipe", "id"],
    });
  }
  if (analysis.recipe.label !== manifest.recipe.label) {
    context.addIssue({
      code: "custom",
      message: "analysis recipe label does not match manifest recipe label",
      path: ["manifest", "recipe", "label"],
    });
  }
  if (analysis.model !== manifest.model) {
    context.addIssue({
      code: "custom",
      message: "analysis model does not match manifest model",
      path: ["manifest", "model"],
    });
  }
  if (analysis.meeting.provider !== manifest.contextProvider) {
    context.addIssue({
      code: "custom",
      message: "analysis provider does not match manifest context provider",
      path: ["manifest", "contextProvider"],
    });
  }
  const invalidTransport =
    (manifest.contextProvider === "file" && manifest.contextTransport !== "file")
    || (manifest.contextProvider === "bluedot" && manifest.contextTransport !== "mcp")
    || (manifest.contextProvider === "granola"
      && manifest.contextTransport !== "mcp"
      && manifest.contextTransport !== "api");
  if (invalidTransport) {
    context.addIssue({
      code: "custom",
      message: "manifest provider and transport combination is invalid",
      path: ["manifest", "contextTransport"],
    });
  }
  if (manifest.mediaSource !== "local-file" && manifest.contextProvider !== "bluedot") {
    context.addIssue({
      code: "custom",
      message: "remote Bluedot media sources require Bluedot context",
      path: ["manifest", "mediaSource"],
    });
  }
}
export const runImportSchema = legacyMeetingPair.superRefine(checkMeetingPair);
export const runImportV4Schema = exactMeetingPair.superRefine(checkMeetingPair);

const legacyVideoPair = z.strictObject({analysis:analysisRunV3Schema, manifest:runManifestV3Schema});
const exactVideoPair = z.strictObject({analysis:analysisRunV5Schema, manifest:runManifestV3Schema});
function checkVideoPair({analysis,manifest}: z.infer<typeof legacyVideoPair> | z.infer<typeof exactVideoPair>, context:z.RefinementCtx) {
  if (analysis.runId !== manifest.runId) {
    context.addIssue({
      code: "custom",
      message: "analysis run ID does not match manifest run ID",
      path: ["manifest", "runId"],
    });
  }
  if (analysis.recipe.id !== manifest.recipe.id) {
    context.addIssue({
      code: "custom",
      message: "analysis recipe does not match manifest recipe",
      path: ["manifest", "recipe", "id"],
    });
  }
  if (analysis.recipe.label !== manifest.recipe.label) {
    context.addIssue({
      code: "custom",
      message: "analysis recipe label does not match manifest recipe label",
      path: ["manifest", "recipe", "label"],
    });
  }
  if (analysis.model !== manifest.model) {
    context.addIssue({
      code: "custom",
      message: "analysis model does not match manifest model",
      path: ["manifest", "model"],
    });
  }
}
export const runImportV3Schema = legacyVideoPair.superRefine(checkVideoPair);
export const runImportV5Schema = exactVideoPair.superRefine(checkVideoPair);
export const versionedRunImportSchema = z.union([
  runImportV4Schema, runImportV5Schema,
  runImportSchema,
  runImportV3Schema,
]);

function declaredVersion(document: unknown): unknown {
  if (document && typeof document === "object" && "schemaVersion" in document) return document.schemaVersion;
}

// Preserve the union diagnostic when the documents declare conflicting or unknown versions.
export function runImportSchemaFor(bundle: Record<string, unknown>) {
  const manifestVersion = declaredVersion(bundle.manifest);
  const analysisVersion = declaredVersion(bundle.analysis);
  if (analysisVersion === 4 && manifestVersion === 2) return runImportV4Schema;
  if (analysisVersion === 5 && manifestVersion === 3) return runImportV5Schema;
  if (manifestVersion === analysisVersion || analysisVersion === undefined || manifestVersion === undefined) {
    const version = analysisVersion ?? manifestVersion;
    if (version === 2) return runImportSchema;
    if (version === 3) return runImportV3Schema;
  }
  return versionedRunImportSchema;
}

// The optional coverage outcome rides beside the durable pair when a run is
// projected. It is validated by `validateVersionedRunImport` (integrity.ts)
// with `analysisOutcomeSchema` rather than inlined here: analysis-outcome.ts
// imports this module's primitives, so a runtime import back into it would be
// a circular module cycle. The type-only import below erases at runtime.
import type { AnalysisOutcome } from "./analysis-outcome.js";

export type RunImport = z.infer<typeof runImportSchema> & {
  outcome?: AnalysisOutcome;
};
export type RunImportV3 = z.infer<typeof runImportV3Schema> & {
  outcome?: AnalysisOutcome;
};
export type RunImportV4 = z.infer<typeof runImportV4Schema> & {outcome?: AnalysisOutcome};
export type RunImportV5 = z.infer<typeof runImportV5Schema> & {outcome?: AnalysisOutcome};
export type MeetingRunImport = RunImport | RunImportV4;
export type VideoRunImport = RunImportV3 | RunImportV5;
export type VersionedRunImport = MeetingRunImport | VideoRunImport;
export function isMeetingRunImport(input: VersionedRunImport): input is MeetingRunImport {
  return (input.analysis.schemaVersion === 2 || input.analysis.schemaVersion === 4) && input.manifest.schemaVersion === 2;
}
export function isVideoRunImport(input: VersionedRunImport): input is VideoRunImport {
  return (input.analysis.schemaVersion === 3 || input.analysis.schemaVersion === 5) && input.manifest.schemaVersion === 3;
}

export function isRunImportV2(
  input: VersionedRunImport,
): input is RunImport {
  return input.analysis.schemaVersion === 2
    && input.manifest.schemaVersion === 2;
}

export function isRunImportV3(
  input: VersionedRunImport,
): input is RunImportV3 {
  return input.analysis.schemaVersion === 3
    && input.manifest.schemaVersion === 3;
}
