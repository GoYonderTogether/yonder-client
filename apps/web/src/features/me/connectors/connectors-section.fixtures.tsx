import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ConnectorDefinition, ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { beforeEach, vi } from "vitest";
import { ConnectorsSection } from "./connectors-section.tsx";
import type { LocalFilesAdapter } from "./local-files-adapter.ts";

const state = vi.hoisted(() => ({
	devices: [] as DeviceSummary[],
	mail: false,
	external: [] as import("@yonder/ui-data").ExternalConnector[],
	change: vi.fn(),
	providerAvailable: true,
	snapshotUnavailable: false,
	accounts: [] as { provider: string; enabled: boolean; status: string; email?: string }[],
	mailError: false,
	mailLoading: false,
	instances: [] as ConnectorInstance[],
	catalog: [] as ConnectorDefinition[],
	answer: vi.fn(),
	question: vi.fn(),
	create: vi.fn(),
	update: vi.fn(),
	remove: vi.fn(),
	refetch: vi.fn(),
	details: vi.fn(),
}));
vi.mock("./connector-follow-ups.tsx", () => ({ ConnectorFollowUps: () => null }));
vi.mock("@yonder/ui-data", () => ({
	useApi: () => ({ customConnectorDetails: state.details }),
	useQuestionCardAction: (...args: unknown[]) => {
		state.question(...args);
		return { mutateAsync: state.answer };
	},
	useConnectorCatalog: () => ({
		data: {
			items:
				state.catalog.length > 0
					? state.catalog
					: ["local-files", "computer-control"].map((id) => ({
							id,
							name: id,
							description: id,
							kind: "device",
							platforms: ["windows"],
						})),
		},
	}),
	useConnectors: () => ({ data: { items: state.instances }, refetch: state.refetch }),
	useDevices: () => ({
		data: { items: state.devices, snapshotUnavailable: state.snapshotUnavailable },
		refetch: state.refetch,
	}),
	useConnectorActions: () => ({
		refresh: state.refetch,
		create: { mutateAsync: state.create },
		update: { mutateAsync: state.update },
		remove: { mutateAsync: state.remove },
	}),
	useExternalConnectors: () => ({ query: { data: { items: state.external } }, change: state.change }),
	useMailProviders: () => ({
		data: { items: state.mail ? [{ id: "gmail", available: state.providerAvailable }] : [] },
		isError: false,
	}),
	useMailAccounts: () => ({
		data: { items: state.accounts, snapshotUnavailable: state.snapshotUnavailable },
		isError: state.mailError,
		isLoading: state.mailLoading,
		refetch: state.refetch,
	}),
	useMailActions: () => ({
		connect: { mutateAsync: vi.fn() },
		update: { mutateAsync: vi.fn() },
		verify: { mutateAsync: vi.fn() },
		remove: { mutateAsync: vi.fn() },
		startOAuth: { mutateAsync: vi.fn() },
		cancelOAuth: { mutateAsync: vi.fn() },
		pollOAuthAttempt: vi.fn(),
		refresh: vi.fn(),
	}),
}));
vi.mock("@yonder/ui-shell", async (original) => ({
	...(await original<object>()),
	useShellChrome: () => ({ mode: "wide" }),
}));
const base: ConnectorInstance = {
	id: "con_a",
	connectorId: "local-files",
	deviceId: "dev_a",
	deviceName: "Windows PC",
	name: "Windows PC",
	scope: "device",
	capabilities: { fileTools: false, terminal: false, desktop: false, browser: false },
	revision: 1,
	status: "online",
	currentDevice: true,
	createdAt: "2026-11-15T00:00:00Z",
};
const both: ConnectorInstance[] = [
	base,
	{
		...base,
		id: "con_b",
		connectorId: "computer-control",
		capabilities: { fileTools: true, terminal: false, desktop: false, browser: false },
	},
];
const firstDevice: DeviceSummary = {
	id: "dev_a",
	name: "Windows PC",
	platform: "windows",
	current: true,
	status: "online",
	lastSeenAt: "2026-11-16T00:00:00Z",
	appVersion: "1",
};
function adapter(): LocalFilesAdapter {
	return {
		supported: true,
		authorize: vi.fn().mockResolvedValue(undefined),
		revoke: vi.fn().mockResolvedValue(undefined),
	};
}
function showOverview(
	localFiles?: LocalFilesAdapter,
	onTryConnector?: (draft: string) => void,
	initialConnectorId?: string,
	initialConnectorDeviceId?: string,
	onAddDevice?: (platforms: readonly DeviceSummary["platform"][]) => void,
	recommendedOnly = false,
	connectorQuestion?: import("./connector-device-switches.tsx").ConnectorQuestion,
) {
	const i18n = createI18n("en");
	const page = (files: LocalFilesAdapter | undefined) => (
		<I18nextProvider i18n={i18n}>
			<ConnectorsSection
				connectorQuestion={connectorQuestion}
				recommendedOnly={recommendedOnly}
				onAddDevice={onAddDevice}
				initialConnectorId={initialConnectorId}
				initialConnectorDeviceId={initialConnectorDeviceId}
				localFiles={files}
				onTryConnector={onTryConnector}
			/>
		</I18nextProvider>
	);
	const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const view = render(page(localFiles), {
		wrapper: ({ children }) => <QueryClientProvider client={cache}>{children}</QueryClientProvider>,
	});
	return (files: LocalFilesAdapter | undefined) => view.rerender(page(files));
}
function showDirectory(...args: Parameters<typeof showOverview>) {
	const refresh = showOverview(...args);
	if (!args[2] && !args[3] && !args[5]) fireEvent.click(screen.getByRole("button", { name: "More ways to browse" }));
	return refresh;
}
function show(...args: Parameters<typeof showDirectory>) {
	const rerender = showOverview(...args);
	if (!args[2] && !args[3]) {
		fireEvent.click(screen.getByRole("button", { name: "Device app permissions" }));
	}
	const offline = screen.queryByText(/^Offline devices/);
	if (offline && state.devices.every((device) => device.status === "offline")) fireEvent.click(offline);
	return rerender;
}
beforeEach(() => {
	state.answer.mockReset();
	state.question.mockReset();
	state.devices = [{ ...firstDevice }];
	state.instances = [];
	state.catalog = [];
	state.mail = false;
	state.external = [];
	state.change.mockReset();
	state.providerAvailable = true;
	state.snapshotUnavailable = false;
	state.accounts = [];
	state.mailError = false;
	state.mailLoading = false;
	state.create.mockReset().mockImplementation(async (body) => ({ ...base, ...body }));
	state.update.mockReset();
	state.remove.mockReset().mockResolvedValue({ ok: true });
	state.refetch.mockReset();
	state.details.mockReset().mockResolvedValue({ manifest: { events: {}, tools: [] } });
});

export { adapter, base, both, firstDevice, show, showDirectory, showOverview, state };
