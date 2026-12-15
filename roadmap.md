# Roadmap

Work planned for this library, driven by the rules of the my-f-startup reference architecture (idempotent requests: service blueprint, section 4). The library stays generic: it depends on neither an event sourcing framework nor a service.

Legend: Done, Partial, Open, Not verified.

| Item | Status | Evidence and note |
|---|---|---|
| Key, response and lease in Firestore, 409 and 422 codes, responses not kept | Done | `createFirestoreIdempotency` and `idempotent` (0.1.0), covered by integration tests on the in-memory Firestore and end to end tests on the emulator |
| Keep only the response, and leave the effect to the handler | Done | The handler receives only the request and must be safe to repeat (0.2.0). Covered by integration tests on the in-memory Firestore and end to end tests on the emulator, including a repetition that takes over a slow request |
| `expiresAt` for a Firestore TTL policy | Done | 24 hours by default (0.1.0). The policy itself belongs to infrastructure code |
| Publish the first version and make the services use it | Open | The services bootstrap registers it first |
| Behavior against a real Firestore and on Cloud Run | Not verified | Tested only on the emulator and on a local Express server |
