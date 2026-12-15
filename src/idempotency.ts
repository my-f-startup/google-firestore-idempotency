import { randomUUID } from "node:crypto";
import { isKept, recordId, toMillis } from "./support";
import type {
  Claim,
  Execution,
  Idempotency,
  IdempotencyOptions,
  IdempotencyRecord,
  IdempotencyRequest,
  StoredResponse,
} from "./types";

const DEFAULT_LEASE_MS = 60_000;
const DEFAULT_EXPIRY_MS = 24 * 60 * 60 * 1000;

export const createFirestoreIdempotency = (options: IdempotencyOptions): Idempotency => {
  const {
    firestore,
    collection,
    logger,
    leaseMs = DEFAULT_LEASE_MS,
    expiryMs = DEFAULT_EXPIRY_MS,
    now = Date.now,
  } = options;

  const recordRef = (id: string) => firestore.collection(collection).doc(id);

  const expiry = () => new Date(now() + expiryMs);

  // The TTL policy removes a document some time after it expires, so the date is checked here too
  const alive = (record: IdempotencyRecord | undefined) => record !== undefined && toMillis(record.expiresAt) > now();

  const claim = ({ caller, operation, key, fingerprint }: IdempotencyRequest): Promise<Claim> => {
    const id = recordId(caller, operation, key);
    const owner = randomUUID();

    return firestore.runTransaction(async (transaction): Promise<Claim> => {
      const stored = (await transaction.get(recordRef(id))).data() as IdempotencyRecord | undefined;
      const record = alive(stored) ? stored : undefined;

      if (record) {
        if (record.fingerprint !== fingerprint) return { status: "reused" };
        if (record.state === "done") return { status: "replay", response: record.response! };
        if (now() - record.startedAt < leaseMs) return { status: "in-progress" };
      }

      const claimed: IdempotencyRecord = {
        state: "processing",
        fingerprint,
        owner,
        startedAt: now(),
        expiresAt: expiry(),
      };
      transaction.set(recordRef(id), claimed);

      return { status: "run", execution: { id, owner } };
    });
  };

  const settle = async ({ id, owner }: Execution, response: StoredResponse): Promise<void> => {
    await firestore.runTransaction(async (transaction) => {
      const record = (await transaction.get(recordRef(id))).data() as IdempotencyRecord | undefined;

      // Another execution took the key over: it answers for it
      if (record?.owner !== owner) {
        logger?.warn({ id }, "The idempotency key was taken over by another execution");
        return;
      }

      if (isKept(response.status)) {
        transaction.set(recordRef(id), { ...record, state: "done", response, expiresAt: expiry() });
      } else {
        transaction.delete(recordRef(id));
      }
    });
  };

  return { claim, settle, logger };
};
