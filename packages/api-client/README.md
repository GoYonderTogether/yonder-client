# @yonder/api-client

Keep React and browser storage out. Inject `TokenStore` and use protocol response types. Web refresh tokens stay in HttpOnly cookies. Packaged shells use OS storage and the shell header.

Concurrent 401s share one refresh and retry once. Rotating twice can revoke the session. Distinguish network errors from API failures. See [client.ts](src/client.ts).
