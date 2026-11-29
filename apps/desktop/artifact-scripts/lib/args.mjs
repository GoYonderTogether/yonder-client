// Command line for render_audit.mjs: help text, flag tables, argument and --fonts parsing.

export const HELP = `render_audit.mjs: render HTML (print CSS) to PDF and PNG and run the render gates

Usage:
  node render_audit.mjs --html <index.html> --pdf <out.pdf> [options]

Required:
  --html <file>               HTML source (self-contained, data: URI assets)
  --pdf <file>                PDF to write (honors @page size via preferCSSPageSize)

Options:
  --page-selector <css>       page wrapper selector for overflow/geometry checks
                              (default ".slide-container, .page, section.slide")
  --fonts "Family:weight,..." faces the design relies on (weight defaults to 400)
  --require-geometry          add "geometry": PDF pages/paper vs DOM page wrappers
  --require-text-floor        add "textFloor": text below 8pt is a failure
  --require-image-resolution  add "images": see README for the thresholds
  --hermetic                  block every network request; blocked ones are failures
  --gate                      exit 3 and set ok=false when any enabled gate fails
  --report <file>             also write the JSON report here
                              (default: <html dir>/render-report.json)
  --png-dir <dir>             PNG output dir (default: <html dir>/render)
  --png-scale <n>             PNG device scale factor (default 1)
  --no-png                    skip PNG output
  --chromium <path>           Chromium executable (or env CHROMIUM_PATH)
  --timeout-ms <n>            page load timeout (default 30000)
  -h, --help                  show this help (exit 0)

Not supported yet: deck/slide flags (--deck*, --slide*, --pptx*, --assemble*).
Environment: ARTIFACT_PLAYWRIGHT_PATH points at a playwright package directory
when it is not installed next to this script.
`;

const VALUE_FLAGS = new Set([
	"html",
	"pdf",
	"page-selector",
	"fonts",
	"report",
	"png-dir",
	"png-scale",
	"chromium",
	"timeout-ms",
]);
const BOOL_FLAGS = new Set([
	"require-geometry",
	"require-text-floor",
	"require-image-resolution",
	"hermetic",
	"gate",
	"no-png",
	"help",
	"h",
]);
const DECK_FLAG = /^(deck|slides?|pptx|presentation|assemble)(-|$)/;

export const DEFAULT_PAGE_SELECTOR = ".slide-container, .page, section.slide";
export const TEXT_FLOOR_PT = 8;
export const TEXT_TARGET_PT = 10;
export const PX_PER_PT = 96 / 72;

export function parseArgs(argv) {
	const args = {};
	const deck = [];
	for (let i = 0; i < argv.length; i++) {
		const tok = argv[i];
		if (!tok.startsWith("-")) return { error: `unexpected argument: ${tok}` };
		let name = tok.replace(/^--?/, "");
		let inline;
		const eq = name.indexOf("=");
		if (eq >= 0) {
			inline = name.slice(eq + 1);
			name = name.slice(0, eq);
		}
		if (DECK_FLAG.test(name)) {
			deck.push(`--${name}`);
			if (inline === undefined && argv[i + 1] && !argv[i + 1].startsWith("--")) i++;
			continue;
		}
		if (BOOL_FLAGS.has(name)) {
			args[name] = true;
		} else if (VALUE_FLAGS.has(name)) {
			const value = inline ?? argv[++i];
			if (value === undefined || (inline === undefined && value.startsWith("--"))) {
				return { error: `--${name} needs a value` };
			}
			args[name] = value;
		} else {
			return { error: `unknown flag: --${name}` };
		}
	}
	return { args, deck };
}

export function parseFonts(spec) {
	if (!spec) return [];
	return spec
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean)
		.map((entry) => {
			const m = entry.match(/^(.*?)(?::(\d{1,4}|normal|bold))?$/);
			const family = m[1].trim().replace(/^["']|["']$/g, "");
			const weight = m[2] === "bold" ? "700" : !m[2] || m[2] === "normal" ? "400" : m[2];
			return { family, weight, label: `${family}:${weight}` };
		});
}
