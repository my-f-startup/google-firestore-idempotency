import type { AddressInfo } from "node:net";
import type { Firestore } from "@google-cloud/firestore";
import { getFirestoreEventStore, STREAM_DOES_NOT_EXIST } from "@emmett-community/emmett-google-firestore";
import express, { type NextFunction, type Request, type Response } from "express";
import { createFirestoreIdempotency, idempotent, useIdempotency } from "../../src";
import type { HttpResponse, IdempotencyOptions } from "../../src";

export const COLLECTION = "orders-idempotency";

type Handler = (request: Request) => Promise<HttpResponse>;

export type OrdersApp = {
  /** `POST /orders/:orderId/items` as the caller of the `x-user` header. */
  post: (options?: PostOptions) => Promise<{ status: number; headers: Headers; body: string }>;
  /** Events stored for the order. */
  items: (orderId?: string) => Promise<number>;
  /** Runs inside the next requests, before the append and after it. */
  hooks: { beforeAppend?: () => Promise<void>; afterAppend?: () => Promise<void> };
  /** How many times the handler ran. */
  runs: () => number;
  close: () => Promise<void>;
};

export type PostOptions = {
  key?: string;
  user?: string | null;
  orderId?: string;
  body?: unknown;
};

const send =
  (status: number, body?: unknown, location?: string): HttpResponse =>
  (response) => {
    if (location) response.setHeader("Location", location);
    if (body === undefined) response.sendStatus(status);
    else response.status(status).json(body);
  };

export const startOrdersApp = async (
  firestore: Firestore,
  overrides: Partial<IdempotencyOptions> = {},
  { register = true } = {}
): Promise<OrdersApp> => {
  const eventStore = getFirestoreEventStore(firestore);
  const hooks: OrdersApp["hooks"] = {};
  let runs = 0;

  // Safe to repeat, as a handler has to be: an operation already in the stream changes nothing
  const addItem: Handler = async (request) => {
    runs += 1;
    const orderId = request.params.orderId;
    const { reject, operationId = null } = request.body as { reject?: number; operationId?: string };

    if (reject) throw Object.assign(new Error("Rejected"), { status: reject });

    const events = await eventStore.readStream(orderId);
    await hooks.beforeAppend?.();
    const applied =
      operationId !== null &&
      events.some((event) => (event.data as { operationId?: string }).operationId === operationId);
    if (!applied) {
      await eventStore.appendToStream(
        orderId,
        [{ type: "ItemAdded", data: { units: 1, operationId } }],
        events.length === 0 ? { expectedStreamVersion: STREAM_DOES_NOT_EXIST } : undefined
      );
    }
    await hooks.afterAppend?.();

    return send(201, { id: orderId }, `/orders/${orderId}/items/1`);
  };

  const app = express();
  app.use(express.json());
  if (register) {
    useIdempotency(app, createFirestoreIdempotency({ firestore, collection: COLLECTION, ...overrides }));
  }
  app.use((request, _response, next) => {
    const uid = request.headers["x-user"];
    if (typeof uid === "string") Object.assign(request, { auth: { uid } });
    next();
  });

  const handler = idempotent(addItem);
  app.post("/orders/:orderId/items", (request, response, next) => {
    handler(request).then((respond) => respond(response), next);
  });
  app.use(
    (
      error: Error & { status?: number; statusCode?: number },
      _request: Request,
      response: Response,
      _next: NextFunction
    ) => {
      response.status(error.status ?? error.statusCode ?? 500).json({ detail: error.message });
    }
  );

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    hooks,
    runs: () => runs,
    items: async (orderId = "order-1") => (await eventStore.readStream(orderId)).length,
    post: async ({ key, user = "user-1", orderId = "order-1", body = {} } = {}) => {
      const response = await fetch(`${url}/orders/${orderId}/items`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(key ? { "idempotency-key": key } : {}),
          ...(user ? { "x-user": user } : {}),
        },
        body: JSON.stringify(body),
      });
      return { status: response.status, headers: response.headers, body: await response.text() };
    },
    close: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
};

/** A promise the test resolves when it wants. */
export const gate = () => {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
};
