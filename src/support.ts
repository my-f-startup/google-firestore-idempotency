import { createHash } from "node:crypto";

/** The `code` of a Firestore error when `create` finds an existing document. */
const ALREADY_EXISTS = 6;

/** Responses after which the same request must run again. Server errors are not kept either. */
const NOT_KEPT = new Set([409, 412, 429]);

export const isKept = (status: number): boolean => status < 500 && !NOT_KEPT.has(status);

export const isAlreadyExists = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  ((error as { code?: unknown }).code === ALREADY_EXISTS ||
    String((error as { message?: unknown }).message).includes("ALREADY_EXISTS"));

const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

// The same data gives the same text, whatever the order of the keys
const canonical = (value: unknown): string => {
  if (typeof value === "bigint") return `"${value.toString()}"`;
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";

  const toJSON = (value as { toJSON?: () => unknown }).toJSON;
  if (typeof toJSON === "function") return canonical(toJSON.call(value));
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;

  const entries = Object.entries(value)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([name, item]) => `${JSON.stringify(name)}:${canonical(item)}`).join(",")}}`;
};

export const fingerprintOf = (request: { params?: unknown; query?: unknown; body?: unknown }): string =>
  sha256(canonical({ params: request.params, query: request.query, body: request.body }));

/** The caller and the key are not stored: the id of the record is their hash with the operation. */
export const recordId = (caller: string, operation: string, key: string): string =>
  sha256(JSON.stringify([caller, operation, key]));

export const toMillis = (value: Date | { toMillis: () => number }): number =>
  value instanceof Date ? value.getTime() : value.toMillis();
