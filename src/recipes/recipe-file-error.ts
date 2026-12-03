import { z } from "zod";

const explanations = {
  "not-json": "is not JSON",
  missing: "is missing",
  "wrong-type": "has the wrong type",
  "too-long": "is too long",
  "too-short": "is too short",
  "too-many": "has too many items",
  "too-few": "has too few items",
  "not-allowed-value": "has a value outside the allowed set or format",
  "unknown-field": "contains an unrecognized field",
  invalid: "is invalid",
} as const;

type LengthCause = "too-long" | "too-short" | "too-many" | "too-few";
type Problem =
  | { cause: LengthCause; limit: number; actual: number }
  | { cause: Exclude<keyof typeof explanations, LengthCause> };

export class RecipeFileError extends Error {
  constructor(readonly details: { field: string; otherIssues: number } & Problem) {
    const counts = "limit" in details ? ` (${details.actual}, limit ${details.limit})` : "";
    super(`Recipe file is invalid: ${details.field} ${explanations[details.cause]}${counts}.`);
  }
}

function problem(issue: z.core.$ZodIssue, value: unknown, trimmedTextLists: z.ZodRawShape): Problem {
  if (value === undefined) return { cause: "missing" };
  switch (issue.code) {
    case "invalid_type": return { cause: "wrong-type" };
    case "invalid_value": return { cause: typeof value === "string" ? "not-allowed-value" : "wrong-type" };
    case "invalid_format": return { cause: "not-allowed-value" };
    case "unrecognized_keys": return { cause: "unknown-field" };
    case "too_big":
    case "too_small": {
      const over = issue.code === "too_big";
      const limit = Number(over ? issue.maximum : issue.minimum);
      if (typeof value === "string") {
        const [list, index] = issue.path;
        const trimmedItem = typeof list === "string" && Object.hasOwn(trimmedTextLists, list)
          && typeof index === "number" && issue.path.length === 2;
        const actual = trimmedItem ? z.util.codePointLength(value.trim()) : value.length;
        return { cause: over ? "too-long" : "too-short", limit, actual };
      }
      if (Array.isArray(value)) return { cause: over ? "too-many" : "too-few", limit, actual: value.length };
    }
  }
  return { cause: "invalid" };
}

export function recipeSchemaError(input: unknown, issues: z.core.$ZodIssue[], trimmedTextLists: z.ZodRawShape): RecipeFileError {
  const first = issues[0]!;
  let field = "";
  let value = input;
  // The recipe shapes use only fixed object properties and array elements.
  // For unrecognized_keys the path ends at the parent. Never append issue.keys or use its message.
  for (const part of first.path) {
    if (typeof part === "number") field += `[${part}]`;
    else if (typeof part === "string") field += field ? "." + part : part;
    value = value !== null && typeof value === "object" && Object.hasOwn(value, part)
      ? (value as Record<PropertyKey, unknown>)[part] : undefined;
  }
  return new RecipeFileError({ field: field || "file", otherIssues: issues.length - 1, ...problem(first, value, trimmedTextLists) });
}
