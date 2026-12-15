import type { Firestore, Timestamp } from "@google-cloud/firestore";
import type { Response } from "express";

export interface Logger {
  debug(context: Record<string, unknown>, message?: string): void;
  info(context: Record<string, unknown>, message?: string): void;
  warn(context: Record<string, unknown>, message?: string): void;
  error(context: Record<string, unknown>, message?: string): void;
}

/** The response of a handler, as the `HttpResponse` of Emmett: a function that writes it. */
export type HttpResponse = (response: Response) => void;

export type IdempotencyOptions = {
  firestore: Firestore;
  collection: string;
  /**
   * How long an unfinished request keeps its key, in milliseconds. A repetition within this time is
   * answered 409; after it, the request runs again.
   *
   * @default 60000
   */
  leaseMs?: number;
  /**
   * How long a key and its response are kept, in milliseconds, through the `expiresAt` field of a
   * Firestore TTL policy.
   *
   * @default 86400000 (24 hours)
   */
  expiryMs?: number;
  /** @default Date.now */
  now?: () => number;
  logger?: Logger;
};

export type StoredResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

/**
 * - `processing`: a request holds the key.
 * - `done`: the response is kept and answers the repetitions.
 */
export type IdempotencyRecord = {
  state: "processing" | "done";
  /** Hash of the parameters, the query and the body of the request. */
  fingerprint: string;
  /** Id of the execution that holds the record. */
  owner: string;
  startedAt: number;
  expiresAt: Date | Timestamp;
  response?: StoredResponse;
};

export type IdempotencyRequest = {
  caller: string;
  operation: string;
  key: string;
  fingerprint: string;
};

export type Execution = {
  id: string;
  owner: string;
};

export type Claim =
  | { status: "run"; execution: Execution }
  | { status: "replay"; response: StoredResponse }
  | { status: "in-progress" }
  | { status: "reused" };

export type Idempotency = {
  /** Takes the key for this execution, or tells why the request does not run. */
  claim: (request: IdempotencyRequest) => Promise<Claim>;
  /** Keeps the response of an execution, or frees its key when the response is not to be kept. */
  settle: (execution: Execution, response: StoredResponse) => Promise<void>;
  /** The logger of the options. */
  logger?: Logger;
};
