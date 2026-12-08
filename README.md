# @my-f-startup/google-firestore-idempotency

`Idempotency-Key` for HTTP APIs on Google Firestore.

An application sends a request and the response is lost. It does not know whether it was done. With the same key in the `Idempotency-Key` header, it can send the request again: the effect is applied once, and the repetition gets the stored response. It works with Express handlers written as functions that return the response, such as the handlers of Emmett, and depends on neither.

---

## Installation

```bash
npm install @my-f-startup/google-firestore-idempotency
```

### Peer Dependencies

- `@google-cloud/firestore` ^7.10.0
- `express` ^4.19.2

---

## Quick Start

Register where the keys are kept, once for the application:

```ts
import { createFirestoreIdempotency, useIdempotency } from "@my-f-startup/google-firestore-idempotency";

useIdempotency(app, createFirestoreIdempotency({ firestore, collection: "orders-idempotency", logger }));
```

Wrap the handlers that create a record or apply a difference:

```ts
import { idempotent } from "@my-f-startup/google-firestore-idempotency";

export const addItem = on(
  idempotent(async (request, { applied, record }) => {
    if (!applied) await eventStore.appendToStream(stream, events, { beforeCommit: record });
    return Created({ createdId: itemId });
  })
);
```

`record` writes, in the transaction of the effect, that the request was applied. When `applied` is `true`, the effect is already stored and only the response is missing: do not apply it again. A handler that appends more than once passes `record` to the last append only, the one that completes the effect, and the appends before it must be safe to repeat.

The caller is `request.auth.uid`, set by your authentication middleware.

---

## Behavior

| Situation | Response |
| --- | --- |
| No `Idempotency-Key` header | The handler runs as any other |
| No signed in caller | The key is ignored and the handler runs as any other |
| New key | The handler runs, and its status, `Content-Type`, `Location`, `ETag` and body are stored |
| Same key and same request, finished | The stored response, and the handler does not run |
| Same key, the first request still running | 409 `IDEMPOTENCY_KEY_IN_PROGRESS` |
| Same key with another body, parameters or query | 422 `IDEMPOTENCY_KEY_REUSED` |
| A response 409, 412, 429 or 5xx | Not stored: a repetition runs again |
| The effect was applied and the response was not stored | The handler runs with `applied: true` |
| A key in an application where `useIdempotency` was not called | The request fails, instead of running unprotected |

A key belongs to one caller and one operation (method and route). The two codes are in a Problem Details body (`application/problem+json`) with a `code` member. The statuses 409 and 422 follow the [IETF draft](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/), which is not a standard yet.

A rejection such as a 403 or a 404 is stored too: the same key gets the same answer until it expires. A client that wants the request evaluated again uses a new key.

The response is stored before it is sent. If storing it fails, it is sent anyway and the error is logged.

---

## A request that does not finish

A key held by a running request is refused for `leaseMs` (60 seconds by default). After that, a repetition runs the handler again. The effect is still applied once: the mark of `record` is created with `create`, so the transaction of the slower execution fails, and it is answered 409.

---

## API

### `createFirestoreIdempotency(options)`

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `firestore` | `Firestore` | required | The Firestore instance, the same one that runs the transactions of the effects |
| `collection` | `string` | required | Collection that holds the keys |
| `leaseMs` | `number` | `60000` | How long an unfinished request keeps its key |
| `expiryMs` | `number` | `86400000` (24 hours) | How long a key and its response are kept, through `expiresAt` |
| `now` | `() => number` | `Date.now` | Clock in milliseconds, for tests |
| `logger` | `Logger` | none | Told when a key was taken over or a response could not be stored |

### `useIdempotency(app, idempotency)`

Makes the `idempotent` handlers of the Express application use it.

### `idempotent(handler)`

`handler(request, { applied, record })` returns the response as a function of the Express response. `idempotent` returns a function of the request, to be passed to `on` of Emmett or to your own route.

---

## Stored documents

```text
<collection>/<hash of caller, operation and key>
  state: "processing" | "released" | "done"
  fingerprint: string (hash of the parameters, the query and the body)
  owner: string
  startedAt: number (milliseconds)
  expiresAt: timestamp
  response: { status, headers, body }  (when done)

<collection>/<same hash>-applied
  owner: string
  expiresAt: timestamp
```

Create a Firestore TTL policy on the `expiresAt` field of the collection. The date is also checked when a key arrives, because the policy removes documents some time after they expire. The stored body is the response of your API: if it carries personal data, it is kept until the key expires.

---

## Testing

The in-memory Firestore of `@emmett-community/emmett-google-firestore/testing` works with this library, so a service can test repeated requests without an emulator.

- Lint: `npm run lint`
- Format check: `npm run format:check`
- Unit: `npm run test:unit`
- Integration (in-memory Firestore): `npm run test:int`
- E2E (Firestore emulator via Testcontainers, requires Docker): `npm run test:e2e`
- All tests: `npm test`

---

## Compatibility

- Node.js: >= 20

---

## Non-goals

- Repeating a request, which is the job of the client
- Deduplicating messages of a broker, which is the job of an inbox
- Creating the TTL policy, which belongs to infrastructure code

---

## Changelog

The [CHANGELOG.md](CHANGELOG.md) file is **automatically generated** during pull requests from Conventional Commits (`feat`, `fix`, `refactor`, `perf`). Do not edit it manually.

---

Made with ❤️ by My F* Startup
