import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fingerprintOf, isAlreadyExists, isKept, recordId } from "../src/support";

void describe("isKept", () => {
  void it("keeps successes and the errors a repetition would not change", () => {
    for (const status of [200, 201, 204, 400, 403, 404, 422]) assert.equal(isKept(status), true, String(status));
  });

  void it("does not keep the responses after which the request must run again", () => {
    for (const status of [409, 412, 429, 500, 502, 503]) assert.equal(isKept(status), false, String(status));
  });
});

void describe("fingerprintOf", () => {
  void it("does not depend on the order of the keys", () => {
    assert.equal(
      fingerprintOf({ body: { a: 1, b: { c: 2, d: 3 } } }),
      fingerprintOf({ body: { b: { d: 3, c: 2 }, a: 1 } })
    );
  });

  void it("changes with the body, the parameters and the query", () => {
    const base = fingerprintOf({ params: { id: "1" }, query: {}, body: { units: 2 } });

    assert.notEqual(base, fingerprintOf({ params: { id: "1" }, query: {}, body: { units: 3 } }));
    assert.notEqual(base, fingerprintOf({ params: { id: "2" }, query: {}, body: { units: 2 } }));
    assert.notEqual(base, fingerprintOf({ params: { id: "1" }, query: { dryRun: "true" }, body: { units: 2 } }));
  });

  void it("tells apart dates and an order of items", () => {
    assert.notEqual(
      fingerprintOf({ body: { at: new Date("2026-01-01") } }),
      fingerprintOf({ body: { at: new Date("2026-01-02") } })
    );
    assert.notEqual(fingerprintOf({ body: [1, 2] }), fingerprintOf({ body: [2, 1] }));
  });
});

void describe("recordId", () => {
  void it("is different for each caller, operation and key", () => {
    const ids = [
      recordId("user-1", "POST /orders", "k1"),
      recordId("user-2", "POST /orders", "k1"),
      recordId("user-1", "POST /refunds", "k1"),
      recordId("user-1", "POST /orders", "k2"),
    ];

    assert.equal(new Set(ids).size, 4);
  });

  void it("is a valid document id for any key", () => {
    assert.match(recordId("user-1", "POST /orders/:id", "a/b/../c".repeat(200)), /^[0-9a-f]{64}$/);
  });
});

void describe("isAlreadyExists", () => {
  void it("recognizes the Firestore error", () => {
    assert.equal(isAlreadyExists({ code: 6 }), true);
    assert.equal(isAlreadyExists(new Error("6 ALREADY_EXISTS: Document already exists")), true);
    assert.equal(isAlreadyExists(new Error("other")), false);
    assert.equal(isAlreadyExists(undefined), false);
  });
});
