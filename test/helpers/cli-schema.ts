import { readFileSync } from "node:fs";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { expect } from "vitest";

export function validateCliDocument(name: string, stdout: string) {
  const document = JSON.parse(stdout);
  const load = (file: string) => JSON.parse(readFileSync(new URL(`../../schemas/cli/${file}.schema.json`, import.meta.url), "utf8"));
  const schema = load(name);
  if (name === "frame") {
    schema.$id = "https://example.invalid/frame.schema.json";
    schema.$defs = {probe: {...load("probe"), $id: "probe.schema.json"}};
  }
  const result = new AjvJsonSchemaValidator().getValidator(schema)(document);
  expect(result.valid, result.errorMessage).toBe(true);
  return document;
}

export function resolves(value: unknown, parts: string[]): boolean {
  if (!parts.length) return true;
  const [key, ...rest] = parts;
  if (key === "*") return Array.isArray(value) && value.length > 0 && value.every(item => resolves(item, rest));
  return typeof value === "object" && value !== null && Object.hasOwn(value, key!)
    && resolves((value as Record<string, unknown>)[key!], rest);
}
