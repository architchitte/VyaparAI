/**
 * Fixed sample responses for MOCK_LLM=true, so the demo works offline / without quota.
 */

export const MOCK_TEXT = "नमस्ते! (mock LLM response)";

type JsonSchema = {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  minItems?: number;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  minimum?: number;
  format?: string;
  default?: unknown;
};

/** Builds a deterministic sample value that satisfies a (simple) JSON schema. */
export function sampleFromJsonSchema(schema: JsonSchema): unknown {
  if (schema.default !== undefined) return schema.default;
  if (schema.const !== undefined) return schema.const;
  if (schema.enum && schema.enum.length > 0) return schema.enum[0];

  const variant = schema.anyOf?.[0] ?? schema.oneOf?.[0];
  if (variant) return sampleFromJsonSchema(variant);

  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== "null") : schema.type;

  switch (type) {
    case "object": {
      const out: Record<string, unknown> = {};
      for (const [key, sub] of Object.entries(schema.properties ?? {})) {
        out[key] = sampleFromJsonSchema(sub);
      }
      return out;
    }
    case "array": {
      const count = Math.max(schema.minItems ?? 1, 1);
      return Array.from({ length: count }, () => sampleFromJsonSchema(schema.items ?? {}));
    }
    case "string":
      if (schema.format === "date") return "2026-01-01";
      if (schema.format === "date-time") return "2026-01-01T10:00:00+05:30";
      return "नमूना";
    case "number":
    case "integer":
      return schema.minimum ?? 0;
    case "boolean":
      return false;
    default:
      return null;
  }
}
