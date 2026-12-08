import assert from "node:assert/strict";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { Firestore, Timestamp } from "@google-cloud/firestore";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { COLLECTION, gate, startOrdersApp, type OrdersApp } from "./support/app";

const projectId = "demo-project";
const LEASE_MS = 1000;

let emulator: StartedTestContainer;
let address = "";
let firestore: Firestore;

const startEmulator = () =>
  new GenericContainer("myfstartup/firebase-emulator-suite:15")
    .withPlatform("linux/amd64")
    .withExposedPorts(4000, 8080)
    .withBindMounts([
      {
        source: path.join(process.cwd(), "test", "firebase", "firebase.json"),
        target: "/app/firebase.json",
        mode: "ro" as const,
      },
      {
        source: path.join(process.cwd(), "test", "firebase", ".firebaserc"),
        target: "/app/.firebaserc",
        mode: "ro" as const,
      },
    ])
    .withEnvironment({ PROJECT_ID: projectId })
    .withWaitStrategy(Wait.forHealthCheck())
    .start();

const resetEmulator = async () => {
  const response = await fetch(`http://${address}/emulator/v1/projects/${projectId}/databases/(default)/documents`, {
    method: "DELETE",
  });
  if (!response.ok) throw new Error(`Failed to reset Firestore emulator: ${response.status}`);
};

void describe("google-firestore-idempotency with the Firestore emulator", () => {
  let clock: number;
  let app: OrdersApp;

  before(async () => {
    emulator = await startEmulator();
    address = `${emulator.getHost()}:${emulator.getMappedPort(8080)}`;
    firestore = new Firestore({
      projectId,
      host: address,
      ssl: false,
      customHeaders: { Authorization: "Bearer owner" },
    });
  });

  after(async () => {
    await app?.close();
    await firestore?.terminate();
    await emulator?.stop();
  });

  beforeEach(async () => {
    await app?.close();
    await resetEmulator();
    clock = Date.now();
    app = await startOrdersApp(firestore, { leaseMs: LEASE_MS, now: () => clock });
  });

  void it("answers a repetition without running, and stores a Firestore timestamp for the TTL policy", async () => {
    const first = await app.post({ key: "k1" });
    const second = await app.post({ key: "k1" });

    assert.equal(second.status, 201);
    assert.equal(second.body, first.body);
    assert.equal(second.headers.get("location"), first.headers.get("location"));
    assert.equal(await app.items(), 1);

    const documents = (await firestore.collection(COLLECTION).get()).docs;
    assert.equal(documents.length, 2);
    for (const document of documents) assert.ok(document.data().expiresAt instanceof Timestamp);
  });

  void it("applies once when many requests with one key arrive together", async () => {
    const responses = await Promise.all(Array.from({ length: 5 }, () => app.post({ key: "k1" })));

    assert.equal(await app.items(), 1);
    for (const response of responses) assert.ok([201, 409].includes(response.status), String(response.status));
    assert.ok(responses.some((response) => response.status === 201));
  });

  void it("does not apply again when the request failed after the append", async () => {
    app.hooks.afterAppend = () => Promise.reject(new Error("The process stopped"));
    await app.post({ key: "k1" });
    app.hooks.afterAppend = undefined;

    const repeated = await app.post({ key: "k1" });

    assert.deepEqual(JSON.parse(repeated.body), { id: "order-1", applied: true });
    assert.equal(await app.items(), 1);
  });

  void it("applies once when a repetition takes over a slow request that then appends", async () => {
    const started = gate();
    const finish = gate();
    app.hooks.beforeAppend = () => {
      started.open();
      return finish.opened;
    };
    const slow = app.post({ key: "k1" });
    await started.opened;

    clock += LEASE_MS + 1;
    app.hooks.beforeAppend = undefined;
    const takeover = await app.post({ key: "k1" });
    finish.open();
    const late = await slow;

    assert.equal(takeover.status, 201);
    assert.equal(late.status, 409);
    assert.equal(await app.items(), 1);
  });
});
