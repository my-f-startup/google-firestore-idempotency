import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { Firestore } from "@google-cloud/firestore";
import { InMemoryFirestore } from "@emmett-community/emmett-google-firestore/testing";
import { COLLECTION, gate, startOrdersApp, type OrdersApp } from "./support/app";

const LEASE_MS = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const code = (response: { body: string }) => (JSON.parse(response.body) as { code?: string }).code;

void describe("google-firestore-idempotency with the in-memory Firestore", () => {
  let firestore: InMemoryFirestore;
  let clock: number;
  let app: OrdersApp;

  const database = () => firestore as unknown as Firestore;
  const documents = async () => (await firestore.collection(COLLECTION).get()).docs;

  beforeEach(async () => {
    firestore = new InMemoryFirestore();
    clock = 1_000_000;
    app = await startOrdersApp(database(), { leaseMs: LEASE_MS, now: () => clock });
  });

  afterEach(async () => {
    await app.close();
  });

  // Feature: Repeat a request safely | Scenario: A finished request is answered again without running
  void it("answers a repetition with the stored status, headers and body, without running", async () => {
    const first = await app.post({ key: "k1" });
    const second = await app.post({ key: "k1" });

    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.equal(second.body, first.body);
    for (const header of ["content-type", "location", "etag"]) {
      assert.equal(second.headers.get(header), first.headers.get(header), header);
    }
    assert.equal(app.runs(), 1);
    assert.equal(await app.items(), 1);
  });

  // Feature: Repeat a request safely | Scenario: A request without a key runs every time
  void it("runs every time without the header, and stores nothing", async () => {
    await app.post();
    await app.post();

    assert.equal(await app.items(), 2);
    assert.equal((await documents()).length, 0);
  });

  // Feature: Repeat a request safely | Scenario: The key of a caller does not affect another caller
  void it("keeps the keys of each caller apart", async () => {
    await app.post({ key: "k1", user: "user-1" });
    await app.post({ key: "k1", user: "user-2" });

    assert.equal(await app.items(), 2);
  });

  // Feature: Repeat a request safely | Scenario: A request without a signed in caller is not protected
  void it("ignores the key without a signed in caller", async () => {
    await app.post({ key: "k1", user: null });
    await app.post({ key: "k1", user: null });

    assert.equal(await app.items(), 2);
    assert.equal((await documents()).length, 0);
  });

  // Feature: Repeat a request safely | Scenario: A key used for another request is refused
  void it("answers 422 for the same key with another body or other parameters", async () => {
    await app.post({ key: "k1", body: { units: 1 } });

    const otherBody = await app.post({ key: "k1", body: { units: 2 } });
    const otherOrder = await app.post({ key: "k1", orderId: "order-2", body: { units: 1 } });

    assert.equal(otherBody.status, 422);
    assert.equal(code(otherBody), "IDEMPOTENCY_KEY_REUSED");
    assert.match(otherBody.headers.get("content-type")!, /application\/problem\+json/);
    assert.equal(otherOrder.status, 422);
    assert.equal(await app.items(), 1);
    assert.equal(await app.items("order-2"), 0);
  });

  // Feature: Repeat a request safely | Scenario: A repetition while the first request runs is refused
  void it("answers 409 while the first request is running", async () => {
    const started = gate();
    const finish = gate();
    app.hooks.beforeAppend = () => {
      started.open();
      return finish.opened;
    };

    const first = app.post({ key: "k1" });
    await started.opened;
    const second = await app.post({ key: "k1" });
    finish.open();

    assert.equal(second.status, 409);
    assert.equal(code(second), "IDEMPOTENCY_KEY_IN_PROGRESS");
    assert.equal((await first).status, 201);
    assert.equal(await app.items(), 1);
  });

  // Feature: Repeat a request safely | Scenario: A rejection is answered again
  void it("stores a rejection and answers it again without running", async () => {
    const first = await app.post({ key: "k1", body: { reject: 403 } });
    const second = await app.post({ key: "k1", body: { reject: 403 } });

    assert.equal(first.status, 403);
    assert.equal(second.status, 403);
    assert.equal(second.body, first.body);
    assert.equal(app.runs(), 1);
  });

  // Feature: Repeat a request safely | Scenario: A temporary failure runs again
  void it("does not store a 409, 412, 429 or 5xx", async () => {
    for (const status of [409, 412, 429, 503]) {
      const key = `k-${status}`;
      await app.post({ key, body: { reject: status } });
      await app.post({ key, body: { reject: status } });
    }

    assert.equal(app.runs(), 8);
    assert.equal((await documents()).length, 0);
  });

  // Feature: Repeat a request safely | Scenario: A request that failed before its response was kept runs again
  void it("runs the handler again when the request failed after the append", async () => {
    const body = { operationId: "op-1" };
    app.hooks.afterAppend = () => Promise.reject(new Error("The process stopped"));
    const failed = await app.post({ key: "k1", body });
    app.hooks.afterAppend = undefined;

    const repeated = await app.post({ key: "k1", body });
    const again = await app.post({ key: "k1", body });

    assert.equal(failed.status, 500);
    assert.equal(repeated.status, 201);
    assert.equal(again.body, repeated.body);
    assert.equal(app.runs(), 2);
    assert.equal(await app.items(), 1);
  });

  // Feature: Repeat a request safely | Scenario: A request that outlives its lease runs again
  void it("lets a repetition take over a slow request, and keeps the response of the repetition", async () => {
    const body = { operationId: "op-1" };
    const started = gate();
    const finish = gate();
    app.hooks.beforeAppend = () => {
      started.open();
      return finish.opened;
    };
    const slow = app.post({ key: "k1", body });
    await started.opened;

    clock += LEASE_MS + 1;
    app.hooks.beforeAppend = undefined;
    const takeover = await app.post({ key: "k1", body });
    finish.open();
    const late = await slow;

    assert.equal(takeover.status, 201);
    // The expected version of the stream lets only one of the two append
    assert.equal(late.status, 412);
    assert.equal(await app.items(), 1);
    assert.equal((await app.post({ key: "k1", body })).body, takeover.body);
  });

  // Feature: Keys expire | Scenario: A key is free again after a day
  void it("runs again after the key expires, and stores the expiry date", async () => {
    await app.post({ key: "k1" });
    for (const document of await documents()) {
      assert.equal((document.data()!.expiresAt as Date).getTime(), clock + DAY_MS);
    }

    clock += DAY_MS + 1;
    const later = await app.post({ key: "k1" });

    assert.equal(later.status, 201);
    assert.equal(await app.items(), 2);
  });

  // Feature: Repeat a request safely | Scenario: An application that did not register it refuses the key
  void it("fails a request with a key when useIdempotency was not called", async () => {
    const unregistered = await startOrdersApp(database(), {}, { register: false });
    try {
      assert.equal((await unregistered.post({ key: "k1" })).status, 500);
      assert.equal((await unregistered.post()).status, 201);
      assert.equal(await unregistered.items(), 1);
    } finally {
      await unregistered.close();
    }
  });
});
