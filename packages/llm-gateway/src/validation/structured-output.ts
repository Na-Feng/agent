import { z } from "zod";

export function parseStructuredOutput<T>(
  text: string,
  schema: z.ZodType<T>,
): T {
  const parsedJson = JSON.parse(text) as unknown;
  return schema.parse(parsedJson);
}

export function safeJsonStringify(value: unknown): string {
  return JSON.stringify(value, null, 2);
}
