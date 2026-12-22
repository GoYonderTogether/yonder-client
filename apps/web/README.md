# @yonder/web

Run `npm run dev -w @yonder/web` on 5173 with cloud on 8090. Build before desktop packaging. `src/lib/config.ts` uses `VITE_API_BASE` or production in Tauri because `tauri://localhost` cannot resolve API paths. Keep explicit Tailwind sources for symlinked packages.

Dev-only Ctrl/⌘+Shift+D affects real data. Expiring access preserves refresh credentials to test 401 recovery. `npm run check` verifies production exclusion.

`src/pages/message-content.test.tsx` guards against raw HTML, unsafe URLs and unsolicited image loads. Model suggestions are editable, never platform defaults.
