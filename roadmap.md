# Roadmap

Work planned for this library, driven by the rules of the my-f-startup reference architecture (idempotent requests: service blueprint, section 4). The library stays generic: it depends on neither an event sourcing framework nor a service.

Legend: Done, Partial, Open, Not verified.

| Item | Status | Evidence and note |
|---|---|---|
| Key, response and lease in Firestore, 409 and 422 codes, responses not kept | Done | `createFirestoreIdempotency` and `idempotent` (0.1.0), covered by integration tests on the in-memory Firestore and end to end tests on the emulator |
| Mark of the effect in the transaction of the append | Done | `record`, created with `create`, tested with a repetition that takes over a slow request (0.1.0) |
| `expiresAt` for a Firestore TTL policy | Done | 24 hours by default (0.1.0). The policy itself belongs to infrastructure code |
| Publish the first version and make the services use it | Open | The services bootstrap registers it first |
| Behavior against a real Firestore and on Cloud Run | Not verified | Tested only on the emulator and on a local Express server |
