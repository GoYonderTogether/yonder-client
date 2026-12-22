# tools/

Repository checks run by CI and locally via `npm run check`. Most scripts have a `.test.mjs` next to them (`check-public-boundary.mjs` currently does not).

| script                           | what it enforces                                                                                                                                                                                                                                             | exit            |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| `check-entry-imports.mjs`        | a workspace package (including nested ones such as `packages/ui/components`) may only be imported through its entry, never `@yonder/protocol/src/...` or a relative path into it                                                                             | 1 on violation  |
| `check-dependency-direction.mjs` | workspace dependencies and imports follow the `LAYERS` table (`@yonder/protocol`, `@yonder/api-client`, `@yonder/ui-*`, `@yonder/chat-*`, `@yonder/auth-presentation`, `@yonder/feature-legal`); `packages/protocol` depends on nothing                      | 1 on violation  |
| `check-file-length.mjs`          | warn at 800 lines, fail at 1200 lines for hand-written source under `packages/`, `apps/`, `tools/`, `scripts/` (exempts tests, fixtures/mocks, `*.css`, `apps/miniprogram/**`, `packages/ui/i18n/src/locales/**`); `docs/architecture.md` fails at 180 lines | 1 at/over limit |
| `check-tailwind-sources.mjs`     | every `packages/ui/**` package whose `src/` writes `className` is matched by an `@source` line (a directory, or a file glob) in `apps/web/src/index.css`, so Tailwind generates its classes                                                                  | 1 on violation  |
| `check-ui-raw-values.mjs`        | in `apps/web/src` and `packages/ui` (not tokens, dev previews, landing CSS, tests): hex/rgb colours, `text-[Npx]`, numeric radii, numeric `font-weight`, `window.confirm(`; counts per file may not exceed `ui-raw-values.baseline.json`                     | 1 on a rise     |
| `check-dead-code.mjs`            | BFS from real entrypoints flags unreachable production files under `packages/` or `apps/`, and checks that workspace `package.json` `"dependencies"` are referenced in that package                                                                          | 1 on violation  |
| `check-public-boundary.mjs`      | scans `apps/` and `packages/` (excluding tests) to keep private server/admin paths and non-local Postgres URLs out of the public GPL-3.0 client                                                                                                              | 1 on violation  |

## Usage

```sh
node tools/check-entry-imports.mjs
node tools/check-dependency-direction.mjs
node tools/check-file-length.mjs            # --warn-at 800 --fail-at 1200 by default
node tools/check-file-length.mjs --root /tmp/fixture
node tools/check-ui-raw-values.mjs --update   # after removing raw values: shrink the baseline
node tools/check-dead-code.mjs
node tools/check-public-boundary.mjs
```

Each script also prints its result on success, so a green CI log says what ran.

## Adding a check

One script, one rule, one `.test.mjs` next to it. The test builds a throwaway tree in the OS temp
directory and asserts both the pass and the failure case — a check that cannot fail is not a check.
Wire it into `npm run check` and into `.github/workflows/ci.yml`.
