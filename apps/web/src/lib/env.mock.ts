/**
 * The native `env_*` commands as the form and the login runtime see them, until the real ones are
 * the only source.
 */
import { vi } from "vitest";
import type { EnvStatus } from "./env.ts";

const ready: EnvStatus = { state: "ready", components: [] };

export const envSetup = {
	supported: true,
	/** What `env_status` answers; set before rendering. */
	current: ready as EnvStatus,
	status: vi.fn(async () => envSetup.current),
	ensure: vi.fn(async () => envSetup.current),
	repair: vi.fn(async (_component: string) => envSetup.current),
	listen: vi.fn(async (listener: () => void) => {
		envSetup.changed = listener;
		return () => {
			envSetup.changed = undefined;
		};
	}),
	/** Set while the form listens: deliver one `env-changed` event. */
	changed: undefined as (() => void) | undefined,
	reset() {
		envSetup.supported = true;
		envSetup.current = ready;
		envSetup.changed = undefined;
		envSetup.status.mockClear();
		envSetup.ensure.mockClear();
		envSetup.repair.mockClear();
		envSetup.listen.mockClear();
	},
};

/**
 * The module `./env.ts` is replaced with. A test file registers it itself, which `vi.mock` hoists
 * above every import, whatever order the imports end up in:
 * `vi.mock("./env.ts", async () => (await import("./env.mock.ts")).envModule());`
 */
export async function envModule() {
	const actual = (await vi.importActual("./env.ts")) as typeof import("./env.ts");
	return {
		envProgress: actual.envProgress,
		envSupported: () => envSetup.supported,
		envStatus: envSetup.status,
		envEnsure: envSetup.ensure,
		envRepair: envSetup.repair,
		listenEnvChanged: envSetup.listen,
	};
}
