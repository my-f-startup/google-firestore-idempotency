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
    assert.equal(documents.length, 1);
    for (const document of documents) assert.ok(document.data().expiresAt instanceof Timestamp);
  });

  void it("runs one of many requests with one key that arrive together", async () => {
    const responses = await Promise.all(Array.from({ length: 5 }, () => app.post({ key: "k1" })));

    assert.equal(await app.items(), 1);
    for (const response of responses) assert.ok([201, 409].includes(response.status), String(response.status));
    assert.ok(responses.some((response) => response.status === 201));
  });

  void it("runs the handler again when the request failed after the append", async () => {
    const body = { operationId: "op-1" };
    app.hooks.afterAppend = () => Promise.reject(new Error("The process stopped"));
    await app.post({ key: "k1", body });
    app.hooks.afterAppend = undefined;

    const repeated = await app.post({ key: "k1", body });

    assert.equal(repeated.status, 201);
    assert.equal(app.runs(), 2);
    assert.equal(await app.items(), 1);
  });

  void it("lets a repetition take over a slow request", async () => {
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
    assert.equal(late.status, 412);
    assert.equal(await app.items(), 1);
  });
});
