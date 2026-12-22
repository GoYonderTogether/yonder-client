# tools/

Run `npm run check` locally and in CI. Use package entries only. Keep private server/admin paths and remote Postgres URLs out of the public client (`check-public-boundary.mjs`). Source warns at 800 lines and fails at 1200. `docs/architecture.md` fails at 180.

Give each new rule a sibling `.test.mjs` with passing and failing temporary fixtures to catch ineffective checks. Register it in `npm run check` and `../.github/workflows/ci.yml`.
