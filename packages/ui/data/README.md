# @yonder/ui-data

Use [hooks](src/hooks/) and [shared query keys](src/query/keys.ts). Keep server data in the query cache. Avoid copying query results to component state or storing secrets in mutation variables.

- [Session tests](src/query/session.test.tsx) and [persistence tests](src/query/persister.test.ts) cover account state. Sign-out must clear account data while preserving device preferences.
- [Realtime events](src/realtime/events.ts) update cached objects. Reconcile optimistic sends by client nonce. Never retry a revoked session as a network interruption.
- Keep access tokens in memory. See [token tests](src/auth/token-store.test.ts).
