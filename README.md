# @my-f-startup/google-firestore-idempotency

`Idempotency-Key` for HTTP APIs on Google Firestore.

An application sends a request and the response is lost. It does not know whether it was done. With the same key in the `Idempotency-Key` header, it can send the request again and get the stored response. It works with Express handlers written as functions that return the response, such as the handlers of Emmett, and depends on neither.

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
  idempotent(async (request) => {
    await addItemToOrder(request.body); // changes nothing when the item is already in the order
    return Created({ createdId: request.body.itemId });
  })
);
```

The library keeps responses, not effects. A request that stops after its effect and before its response is stored runs again, so the handler must be safe to repeat: an operation already applied changes nothing. A difference, such as consuming two units, carries an id of the operation that is stored with the effect.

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
| The response was not stored | A repetition runs the handler again, after the lease |
| A key in an application where `useIdempotency` was not called | The request fails, instead of running unprotected |

A key belongs to one caller and one operation (method and route). The two codes are in a Problem Details body (`application/problem+json`) with a `code` member. The statuses 409 and 422 follow the [IETF draft](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/), which is not a standard yet.

A rejection such as a 403 or a 404 is stored too: the same key gets the same answer until it expires. A client that wants the request evaluated again uses a new key.

The response is stored before it is sent. If storing it fails, it is sent anyway and the error is logged.

---

## A request that does not finish

A key held by a running request is refused for `leaseMs` (60 seconds by default). After that, a repetition runs the handler again, even if the first execution is still running. Whatever stores the effect has to accept only one of the two, as an event store does with the expected version of a stream.

---

## API

### `createFirestoreIdempotency(options)`

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `firestore` | `Firestore` | required | The Firestore instance |
| `collection` | `string` | required | Collection that holds the keys |
| `leaseMs` | `number` | `60000` | How long an unfinished request keeps its key |
| `expiryMs` | `number` | `86400000` (24 hours) | How long a key and its response are kept, through `expiresAt` |
| `now` | `() => number` | `Date.now` | Clock in milliseconds, for tests |
| `logger` | `Logger` | none | Told when a key was taken over or a response could not be stored |

### `useIdempotency(app, idempotency)`

Makes the `idempotent` handlers of the Express application use it.

### `idempotent(handler)`

`handler(request)` returns the response as a function of the Express response. `idempotent` returns a function of the request, to be passed to `on` of Emmett or to your own route.

---

## Stored documents

```text
<collection>/<hash of caller, operation and key>
  state: "processing" | "done"
  fingerprint: string (hash of the parameters, the query and the body)
  owner: string
  startedAt: number (milliseconds)
  expiresAt: timestamp
  response: { status, headers, body }  (when done)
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
