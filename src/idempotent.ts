import type { Application, Request, Response } from "express";
import { fingerprintOf } from "./support";
import type { Execution, HttpResponse, Idempotency, StoredResponse } from "./types";

const HEADER = "idempotency-key";
const LOCALS = "firestoreIdempotency";
const KEPT_HEADERS = ["content-type", "location", "etag"];

/** Makes `idempotent` handlers of this application keep their keys in `idempotency`. */
export const useIdempotency = (app: Application, idempotency: Idempotency): void => {
  app.locals[LOCALS] = idempotency;
};

const problem =
  (status: number, title: string, code: string, detail: string): HttpResponse =>
  (response) => {
    response.statusCode = status;
    response.setHeader("Content-Type", "application/problem+json");
    response.end(JSON.stringify({ type: "about:blank", title, status, detail, code }));
  };

const inProgress = problem(
  409,
  "Conflict",
  "IDEMPOTENCY_KEY_IN_PROGRESS",
  "A request with this idempotency key is still running. Try again."
);

const reused = problem(
  422,
  "Unprocessable Entity",
  "IDEMPOTENCY_KEY_REUSED",
  "This idempotency key was already used with another request."
);

const replay =
  ({ status, headers, body }: StoredResponse): HttpResponse =>
  (response) => {
    response.statusCode = status;
    for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
    response.end(body);
  };

const keptHeaders = (response: Response): Record<string, string> => {
  const headers: Record<string, string> = {};
  for (const name of KEPT_HEADERS) {
    const value = response.getHeader(name);
    if (value !== undefined) headers[name] = String(value);
  }
  return headers;
};

/**
 * Keeps the response before it leaves, whoever writes it: the handler or the error handler of the
 * application. A failure to keep it does not stop the response.
 */
const settleOnEnd = (response: Response, execution: Execution, idempotency: Idempotency): void => {
  const end = response.end.bind(response) as (...args: unknown[]) => Response;

  response.end = ((...args: unknown[]) => {
    response.end = end as Response["end"];
    const [chunk] = args;
    const body = typeof chunk === "string" || Buffer.isBuffer(chunk) ? chunk.toString() : "";

    void idempotency
      .settle(execution, { status: response.statusCode, headers: keptHeaders(response), body })
      .catch((error: unknown) => {
        idempotency.logger?.error(
          { id: execution.id, err: error },
          "Failed to keep the response of an idempotency key"
        );
      })
      .finally(() => end(...args));

    return response;
  }) as Response["end"];
};

/**
 * Wraps an HTTP handler so that a request repeated with the same `Idempotency-Key` header gets the
 * stored response. Without the header, or without a signed in caller (`request.auth.uid`), the
 * handler runs as any other. A request that did not finish runs again, so the handler must be safe
 * to repeat.
 *
 * @example
 * export const createOrder = on(
 *   idempotent(async (request) => {
 *     await placeOrder(request.body); // changes nothing when the order is already placed
 *     return Created({ createdId: request.body.orderId });
 *   })
 * );
 */
export const idempotent =
  <RequestType extends Request>(handle: (request: RequestType) => HttpResponse | Promise<HttpResponse>) =>
  async (request: RequestType): Promise<HttpResponse> => {
    const key = request.headers[HEADER];
    if (typeof key !== "string" || key === "") return handle(request);

    const idempotency = request.app.locals[LOCALS] as Idempotency | undefined;
    if (!idempotency) {
      throw new Error("The request has an Idempotency-Key, but useIdempotency was not called for this application");
    }

    const caller = (request as { auth?: { uid?: string } }).auth?.uid;
    if (!caller) return handle(request);

    const route = (request.route as { path?: string } | undefined)?.path ?? request.path;
    const claim = await idempotency.claim({
      caller,
      operation: `${request.method} ${request.baseUrl}${route}`,
      key,
      fingerprint: fingerprintOf(request),
    });

    if (claim.status === "replay") return replay(claim.response);
    if (claim.status === "in-progress") return inProgress;
    if (claim.status === "reused") return reused;

    settleOnEnd(request.res!, claim.execution, idempotency);
    return handle(request);
  };
