// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { DeviceSummary, Provider } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";

const actions = vi.hoisted(() => ({
	save: vi.fn().mockResolvedValue({}),
	readDevices: vi.fn().mockResolvedValue({ items: [] }),
	discoverModels: vi.fn().mockResolvedValue({ models: ["m1", "m2"] }),
}));
vi.mock("@yonder/ui-data", () => ({
	useProviderActions: () => actions,
	useDevices: () => ({ data: { items: [] }, isLoading: false, isError: false }),
	useProviderTest: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

import { ProviderEditor } from "./provider-editor.tsx";

const provider: Provider = {
	id: "p1",
	scope: "user",
	origin: "cloud",
	name: "Provider",
	baseUrl: "https://example.org",
	protocol: "openai-chat",
	models: ["m1"],
	keyConfigured: true,
	enabled: true,
	isDefault: false,
};

test("provider fields use inline appearance without important overrides", () => {
	for (const file of [
		"provider-editor",
		"provider-editor-advanced",
		"provider-custom-headers",
		"provider-model-slots",
	]) {
		const source = readFileSync(resolve(import.meta.dirname, `${file}.tsx`), "utf8");
		expect(source, file).not.toMatch(/!important|[\w\]]!(?=[\s"`])|--control-md:/);
	}
});

test("an existing provider only allows saving edits", () => {
	actions.save.mockClear();
	const { container } = render(
		<I18nextProvider i18n={createI18n("en")}>
			<ProviderEditor provider={provider} onDone={() => {}} />
		</I18nextProvider>,
	);
	const button = screen.getByRole("button", { name: "Save" });
	const name = screen.getByRole("textbox", { name: "Name" });
	expect(button).toBeDisabled();
	expect(screen.queryByRole("radiogroup", { name: "Provider preset" })).toBeNull();
	fireEvent.submit(container.querySelector("form") as HTMLFormElement);
	expect(actions.save).not.toHaveBeenCalled();
	fireEvent.change(name, { target: { value: "Edited" } });
	expect(button).toBeEnabled();
	fireEvent.change(name, { target: { value: provider.name } });
	expect(button).toBeDisabled();
	const toggle = screen.getByRole("switch");
	fireEvent.click(toggle);
	expect(button).toBeEnabled();
	fireEvent.click(toggle);
	expect(button).toBeDisabled();
});

test("switching presets waits for confirmation and restores the selected radio on cancel", () => {
	const dirty = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ProviderEditor onDirtyChange={dirty} onDone={() => {}} />
		</I18nextProvider>,
	);
	fireEvent.change(screen.getByLabelText("API key"), { target: { value: "fixture" } });
	const custom = screen.getByRole("radio", { name: "Custom" });
	const deepSeek = screen.getByRole("radio", { name: "DeepSeek" });
	deepSeek.focus();
	fireEvent.click(deepSeek);
	expect(screen.getByRole("dialog")).toHaveTextContent("Discard your changes?");
	fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(screen.getByLabelText("API key")).toHaveValue("fixture");
	expect(custom).toBeChecked();
	expect(custom).toHaveFocus();
	fireEvent.keyDown(custom, { key: "ArrowRight" });
	fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
	expect(deepSeek).toBeChecked();
	expect(deepSeek).toHaveFocus();
	expect(screen.getByLabelText("API key")).toHaveValue("");
	expect(screen.getByRole("link", { name: "Get API key" })).toHaveAttribute(
		"href",
		"https://platform.deepseek.com/api_keys",
	);
	expect(dirty).toHaveBeenLastCalledWith(true);
	fireEvent.click(custom);
	fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
	expect(screen.queryByRole("link", { name: "Get API key" })).toBeNull();
	expect(screen.getByRole("textbox", { name: "Request model" })).toHaveValue("");
	expect(dirty).toHaveBeenLastCalledWith(false);
});

test("a failed model fetch leaves the button ready for another try", async () => {
	actions.discoverModels.mockReset();
	actions.discoverModels.mockRejectedValueOnce(new Error("503")).mockResolvedValueOnce({ models: ["m1"] });
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ProviderEditor provider={provider} onDone={() => {}} />
		</I18nextProvider>,
	);
	const button = screen.getByRole("button", { name: "Get models" });
	fireEvent.click(button);
	await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Could not get models"));
	// The first attempt failed, so the button must be pressable again rather than stuck loading.
	expect(screen.getByRole("button", { name: "Get models" })).toBeEnabled();
	fireEvent.click(screen.getByRole("button", { name: "Get models" }));
	await waitFor(() => expect(actions.discoverModels).toHaveBeenCalledTimes(2));
	actions.discoverModels.mockReset();
	actions.discoverModels.mockResolvedValue({ models: ["m1", "m2"] });
});

test("editing never displays a stored key and discovery reuses it only by provider id", async () => {
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ProviderEditor provider={provider} onDone={() => {}} />
		</I18nextProvider>,
	);
	expect(screen.getByText("API key")).toBeInTheDocument();
	expect(screen.getByText("Saved")).toBeInTheDocument();
	expect(screen.queryByLabelText("API key")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Get models" }));
	await waitFor(() =>
		expect(actions.discoverModels).toHaveBeenCalledWith({
			baseUrl: "https://example.org",
			protocol: "openai-chat",
			providerId: "p1",
		}),
	);
	expect(await screen.findByRole("checkbox", { name: "m2" })).not.toBeChecked();
	fireEvent.click(screen.getByRole("button", { name: "Apply" }));
	expect(screen.queryByDisplayValue("m2")).toBeNull();
	fireEvent.change(screen.getByRole("textbox", { name: "Request URL" }), {
		target: { value: "https://other.example.org" },
	});
	// Changing the address makes the stored key unusable, so the form asks for it again.
	const key = screen.getByLabelText("API key");
	expect(key).toHaveValue("");
	expect(key).toHaveAttribute("type", "password");
	expect(screen.queryByText("Enter the key again after changing the address or protocol.")).toBeNull();
	expect(screen.getByRole("button", { name: "Get models" })).toBeDisabled();
});

test("a saved provider requires a fresh key after a path or protocol change", () => {
	actions.save.mockClear();
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ProviderEditor provider={provider} onDone={() => {}} />
		</I18nextProvider>,
	);
	const url = screen.getByRole("textbox", { name: "Request URL" });
	fireEvent.change(url, { target: { value: "https://example.org/other-path" } });
	expect(screen.getByLabelText("API key")).toHaveValue("");
	expect(screen.getByRole("button", { name: "Get models" })).toBeDisabled();
	fireEvent.click(screen.getByRole("button", { name: "Save" }));
	expect(actions.save).not.toHaveBeenCalled();
	fireEvent.change(url, { target: { value: provider.baseUrl } });
	expect(screen.getByText("Saved")).toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: /^Protocol:/ }));
	fireEvent.click(screen.getByRole("option", { name: "Anthropic Messages" }));
	expect(screen.getByLabelText("API key")).toHaveValue("");
	expect(screen.getByRole("button", { name: "Get models" })).toBeDisabled();
});

test("an empty name cannot be saved, but a provider may be saved without models", async () => {
	actions.save.mockClear();
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ProviderEditor provider={provider} onDone={() => {}} />
		</I18nextProvider>,
	);
	const name = screen.getByRole("textbox", { name: "Name" });
	fireEvent.change(name, { target: { value: " " } });
	fireEvent.click(screen.getByRole("button", { name: "Save" }));
	expect(screen.getByRole("alert")).toHaveTextContent("Enter a name, a valid URL and a key.");
	expect(actions.save).not.toHaveBeenCalled();
	fireEvent.change(name, { target: { value: "Provider" } });
	// A provider may be saved without any model: they can be fetched or added later.
	fireEvent.change(screen.getByRole("textbox", { name: "Request model" }), { target: { value: " " } });
	fireEvent.click(screen.getByRole("button", { name: "Save" }));
	await waitFor(() => expect(actions.save).toHaveBeenCalledTimes(1));
});

const myDevice: DeviceSummary = {
	id: "desktop-a",
	name: "My Mac",
	platform: "macos",
	appVersion: "1",
	current: true,
	status: "online",
	lastSeenAt: "2026-11-22T10:30:00.000Z",
};
const remote: DeviceSummary = { ...myDevice, id: "desktop-b", name: "Other desktop", current: false };
const nativeEndpoint = { endpointId: "device-opaque-one", revision: 1, label: "Local model", protocol: "openai-chat" };
const remoteEndpoint = {
	endpointId: "device-opaque-two",
	revision: 1,
	label: "Office Local",
	protocol: "openai-chat",
} as const;
const advertised = (endpoint = nativeEndpoint) => ({
	...myDevice,
	modelEndpoints: [{ ...endpoint }],
});
function startLocal({ native = false }: { native?: boolean } = {}) {
	actions.save.mockClear();
	actions.discoverModels.mockClear();
	actions.readDevices
		.mockReset()
		.mockResolvedValue({ items: [advertised(), { ...remote, modelEndpoints: [remoteEndpoint] }] });
	const invoke = vi.fn().mockResolvedValue(nativeEndpoint);
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ProviderEditor
				devices={[myDevice, { ...remote, modelEndpoints: [remoteEndpoint] }]}
				registerEndpoint={native ? invoke : undefined}
				onDone={() => {}}
			/>
		</I18nextProvider>,
	);
	return invoke;
}
function chooseDevice(name: RegExp) {
	fireEvent.click(screen.getByRole("button", { name: /^Run on:/ }));
	fireEvent.click(screen.getByRole("option", { name }));
}

test("a clean form switches presets immediately", () => {
	startLocal();
	fireEvent.click(screen.getByRole("radio", { name: "DeepSeek" }));
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(screen.getByRole("textbox", { name: "Request URL" })).toHaveValue("https://api.deepseek.com");
});

test("a cloud draft keeps its key through path edits and incomplete URLs but never across origins", () => {
	startLocal();
	const url = screen.getByRole("textbox", { name: "Request URL" });
	const key = screen.getByLabelText("API key");
	const address = (value: string) => fireEvent.change(url, { target: { value } });
	address("https://example.org/v1");
	fireEvent.change(key, { target: { value: "fixture" } });
	address("https://EXAMPLE.org:443/v2");
	expect(key).toHaveValue("fixture");
	address("https://");
	expect(key).toHaveValue("fixture");
	address("https://other.example.org/v1");
	expect(key).toHaveValue("");
	fireEvent.change(key, { target: { value: "fixture" } });
	address("https://other.example.org:8443/v1");
	expect(key).toHaveValue("");
});

test("a cloud key entered before the URL binds to its first origin and clears on protocol or location changes", () => {
	startLocal({ native: true });
	chooseDevice(/^Cloud$/);
	const url = screen.getByRole("textbox", { name: "Request URL" });
	const key = screen.getByLabelText("API key");
	fireEvent.change(key, { target: { value: "fixture" } });
	fireEvent.change(url, { target: { value: "https://" } });
	fireEvent.change(url, { target: { value: "https://example.org" } });
	expect(key).toHaveValue("fixture");
	fireEvent.change(url, { target: { value: "https://other.example.org" } });
	expect(key).toHaveValue("");
	fireEvent.change(key, { target: { value: "fixture" } });
	fireEvent.click(screen.getByRole("button", { name: /^Protocol:/ }));
	fireEvent.click(screen.getByRole("option", { name: "Anthropic Messages" }));
	expect(key).toHaveValue("");
	fireEvent.change(key, { target: { value: "fixture" } });
	chooseDevice(/My Mac.*Online/);
	expect(screen.getByLabelText("API key")).toHaveValue("");
	chooseDevice(/^Cloud$/);
	expect(screen.getByLabelText("API key")).toHaveValue("");
});

test("cloud cannot send localhost, and native registers a single exact address before device discovery and save", async () => {
	const invoke = startLocal({ native: true });
	expect(screen.getByRole("button", { name: /^Run on:/ })).toHaveTextContent(/My Mac.*Online/);
	chooseDevice(/^Cloud$/);
	const advanced = screen.getByRole("button", { name: "Advanced settings" });
	fireEvent.click(advanced);
	expect(advanced).toHaveAttribute("aria-expanded", "false");
	const request = screen.getByRole("textbox", { name: "Request URL" });
	fireEvent.change(request, { target: { value: "http://localhost:11434/v1/" } });
	fireEvent.click(screen.getByRole("button", { name: "Save" }));
	expect(screen.getByRole("alert")).toHaveTextContent("Choose a device for localhost.");
	expect(advanced).toHaveAttribute("aria-expanded", "true");
	expect(actions.save).not.toHaveBeenCalled();
	expect(invoke).not.toHaveBeenCalled();
	chooseDevice(/My Mac.*Online/);
	expect(screen.getByLabelText("API key")).toHaveValue("");
	expect(screen.getByLabelText("API key")).not.toBeRequired();
	expect(screen.getByRole("textbox", { name: "Request URL" })).toHaveValue("http://localhost:11434/v1/");
	fireEvent.click(screen.getByRole("button", { name: "Get models" }));
	await waitFor(() =>
		expect(actions.discoverModels).toHaveBeenCalledWith({
			protocol: "openai-chat",
			origin: "device",
			deviceId: myDevice.id,
			endpointId: nativeEndpoint.endpointId,
		}),
	);
	// The native registration speaks the device wire's own names, not the upstream's four.
	expect(invoke).toHaveBeenCalledExactlyOnceWith({
		deviceId: myDevice.id,
		baseUrl: "http://localhost:11434/v1",
		label: "Local model",
		protocol: "openai-chat",
	});
	fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Local" } });
	fireEvent.click(await screen.findByRole("checkbox", { name: "m1" }));
	fireEvent.click(screen.getByRole("button", { name: "Apply" }));
	fireEvent.click(screen.getByRole("button", { name: "Save" }));
	await waitFor(() =>
		expect(actions.save).toHaveBeenCalledWith(undefined, {
			name: "Local",
			note: null,
			models: ["m1"],
			disabledModels: [],
			// Each discovered row arrives with the id as its display name, so a save states it.
			metadata: { m1: { name: "m1" } },
			protocol: "openai-chat",
			origin: "device",
			deviceId: myDevice.id,
			endpointId: nativeEndpoint.endpointId,
			// The channel the save declares: this one answers on the device only.
			transports: ["device"],
		}),
	);
	expect(invoke).toHaveBeenCalledTimes(1);
});
test("Web shows only advertised exact endpoints and never accepts an address or key for a remote desktop", async () => {
	const invoke = startLocal();
	const advanced = screen.getByRole("button", { name: "Advanced settings" });
	expect(advanced).toHaveAttribute("aria-expanded", "false");
	expect(screen.queryByRole("button", { name: /^Run on:/ })).toBeNull();
	fireEvent.click(advanced);
	expect(screen.getByRole("textbox", { name: "Note" })).not.toBeRequired();
	chooseDevice(/Other desktop.*Online/);
	expect(screen.queryByRole("option", { name: /My Mac/ })).toBeNull();
	expect(screen.queryByRole("textbox", { name: "Request URL" })).toBeNull();
	expect(screen.queryByLabelText("API key")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /Request URL:/ }));
	fireEvent.click(screen.getByRole("option", { name: "Office Local" }));
	fireEvent.click(screen.getByRole("button", { name: "Get models" }));
	await waitFor(() =>
		expect(actions.discoverModels).toHaveBeenCalledWith({
			protocol: "openai-chat",
			origin: "device",
			deviceId: remote.id,
			endpointId: remoteEndpoint.endpointId,
		}),
	);
	expect(invoke).not.toHaveBeenCalled();
	expect(actions.readDevices).not.toHaveBeenCalled();
});

test("switching desktop presets clears device credentials and headers", () => {
	startLocal({ native: true });
	fireEvent.change(screen.getByLabelText("API key"), { target: { value: "fixture" } });
	fireEvent.click(screen.getByRole("button", { name: "Add header" }));
	fireEvent.change(screen.getByRole("textbox", { name: "Header name" }), { target: { value: "X-Realm" } });
	fireEvent.click(screen.getByRole("radio", { name: "DeepSeek" }));
	fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
	expect(screen.getByRole("textbox", { name: "Request URL" })).toHaveValue("https://api.deepseek.com");
	expect(screen.getByLabelText("API key")).toHaveValue("");
	expect(screen.queryByRole("textbox", { name: "Header name" })).toBeNull();
});

function enterDeviceHeader() {
	fireEvent.click(screen.getByRole("button", { name: "Add header" }));
	fireEvent.change(screen.getByRole("textbox", { name: "Header name" }), { target: { value: "X-Realm" } });
	fireEvent.change(screen.getByRole("textbox", { name: "Header value" }), { target: { value: "fixture" } });
}

test("a manual local URL edit cannot register the previous destination's custom headers", async () => {
	const invoke = startLocal({ native: true });
	const url = screen.getByRole("textbox", { name: "Request URL" });
	fireEvent.change(url, { target: { value: "http://localhost:8788/v1" } });
	enterDeviceHeader();
	fireEvent.click(screen.getByRole("button", { name: "Advanced settings" }));
	fireEvent.change(url, { target: { value: "http://localhost:11434/v1" } });
	fireEvent.click(screen.getByRole("button", { name: "Get models" }));
	await waitFor(() =>
		expect(invoke).toHaveBeenCalledExactlyOnceWith({
			deviceId: myDevice.id,
			baseUrl: "http://localhost:11434/v1",
			label: "Local model",
			protocol: "openai-chat",
		}),
	);
});

test("a local key is discarded when its address changes, and switching to cloud never copies the local credential or address", () => {
	const invoke = startLocal({ native: true });
	chooseDevice(/My Mac.*Online/);
	fireEvent.change(screen.getByRole("textbox", { name: "Request URL" }), {
		target: { value: "http://localhost:8788/v1" },
	});
	fireEvent.change(screen.getByLabelText("API key"), { target: { value: "synthetic-a" } });
	fireEvent.change(screen.getByRole("textbox", { name: "Request URL" }), {
		target: { value: "http://localhost:11434/v1" },
	});
	expect(screen.getByLabelText("API key")).toHaveValue("");
	fireEvent.change(screen.getByLabelText("API key"), { target: { value: "synthetic-b" } });
	chooseDevice(/^Cloud$/);

	expect(screen.getByLabelText("API key")).toHaveValue("");
	expect(screen.getByRole("textbox", { name: "Request URL" })).toHaveValue("");
	expect(invoke).not.toHaveBeenCalled();
	expect(actions.discoverModels).not.toHaveBeenCalled();
});

test("changing protocol at the same local URL requires a separately approved endpoint", async () => {
	const invoke = startLocal({ native: true });
	const anthropic = { ...nativeEndpoint, endpointId: "anthropic-opaque", protocol: "anthropic-messages" } as const;
	invoke.mockResolvedValueOnce(nativeEndpoint).mockResolvedValueOnce(anthropic);
	actions.readDevices.mockResolvedValue({
		items: [{ ...myDevice, modelEndpoints: [advertised().modelEndpoints[0], anthropic] }],
	});
	chooseDevice(/My Mac.*Online/);
	fireEvent.change(screen.getByRole("textbox", { name: "Request URL" }), {
		target: { value: "http://127.0.0.1:8788/v1" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Get models" }));
	await waitFor(() => expect(actions.discoverModels).toHaveBeenCalledTimes(1));
	fireEvent.click(await screen.findByRole("button", { name: "Apply" }));

	fireEvent.change(screen.getByLabelText("API key"), { target: { value: "synthetic-old-protocol-key" } });
	enterDeviceHeader();
	fireEvent.click(screen.getByRole("button", { name: /^Protocol:/ }));
	fireEvent.click(screen.getByRole("option", { name: "Anthropic Messages" }));

	expect(screen.getByLabelText("API key")).toHaveValue("");
	fireEvent.click(screen.getByRole("button", { name: "Get models" }));
	await waitFor(() =>
		expect(actions.discoverModels).toHaveBeenLastCalledWith({
			protocol: "anthropic-messages",
			origin: "device",
			deviceId: myDevice.id,
			endpointId: anthropic.endpointId,
		}),
	);
	expect(invoke).toHaveBeenCalledTimes(2);
	// The native registration speaks the device wire's name for the same wire.
	expect(invoke).toHaveBeenLastCalledWith({
		deviceId: myDevice.id,
		baseUrl: "http://127.0.0.1:8788/v1",
		label: "Local model",
		protocol: "anthropic-messages",
	});
});

test("Add Provider reports current asynchronous failures, not validation or successful API responses", async () => {
	const onAddFailure = vi.fn();
	const onDone = vi.fn();
	const rejected = new Error("test rejection");
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ProviderEditor
				preset={{ id: "custom", name: "Provider", baseUrl: "https://example.org", models: "m1", keyUrl: null }}
				onAddFailure={onAddFailure}
				onDone={onDone}
			/>
		</I18nextProvider>,
	);
	const save = screen.getByRole("button", { name: "Save" });
	fireEvent.click(save);
	expect(onAddFailure).not.toHaveBeenCalled();

	fireEvent.change(screen.getByLabelText("API key"), { target: { value: "fixture" } });
	const discover = screen.getByRole("button", { name: "Get models" });
	actions.discoverModels.mockResolvedValueOnce({ models: [] });
	fireEvent.click(discover);
	await screen.findByRole("alert");
	expect(onAddFailure).not.toHaveBeenCalled();

	actions.discoverModels.mockRejectedValueOnce(rejected);
	fireEvent.click(discover);
	await waitFor(() => expect(onAddFailure).toHaveBeenCalledExactlyOnceWith("discover", rejected, expect.any(Number)));

	actions.save.mockRejectedValueOnce(rejected);
	fireEvent.click(save);
	await waitFor(() => expect(onAddFailure).toHaveBeenCalledWith("save", rejected, expect.any(Number)));
	expect(onAddFailure).toHaveBeenCalledTimes(2);
	actions.save.mockResolvedValueOnce({});
	fireEvent.click(save);
	await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
	expect(onAddFailure).toHaveBeenCalledTimes(2);
});

test("a device provider may also answer from the cloud, and the save names both channels", async () => {
	const invoke = startLocal({ native: true });
	chooseDevice(/My Mac.*Online/);
	// The one address field carries the device's own address once a device is chosen.
	fireEvent.change(screen.getByRole("textbox", { name: "Request URL" }), {
		target: { value: "http://localhost:8788/v1" },
	});
	const alsoCloud = screen.getByRole("checkbox", { name: /Also call it from the cloud/ });
	expect(alsoCloud).not.toBeChecked();
	fireEvent.click(alsoCloud);
	expect(alsoCloud).toBeChecked();
	fireEvent.change(screen.getByRole("textbox", { name: "Cloud URL" }), {
		target: { value: "https://api.example.org" },
	});
	fireEvent.change(screen.getByLabelText("Cloud API key"), { target: { value: "fixture-cloud" } });
	fireEvent.change(screen.getByLabelText("API key"), { target: { value: "fixture-local" } });
	fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Local" } });
	fireEvent.click(screen.getByRole("button", { name: "Get models" }));
	await waitFor(() =>
		expect(actions.discoverModels).toHaveBeenCalledWith({
			protocol: "openai-chat",
			baseUrl: "https://api.example.org",
			apiKey: "fixture-cloud",
		}),
	);
	fireEvent.click(await screen.findByRole("button", { name: "Apply" }));

	fireEvent.click(screen.getByRole("button", { name: "Save" }));
	await waitFor(() => expect(actions.save).toHaveBeenCalled());
	// Both channels travel, cloud first: a run tries the server's own call, then the device.
	expect(actions.save.mock.calls[0]?.[1]).toMatchObject({
		transports: ["cloud", "device"],
		apiKey: "fixture-cloud",
		baseUrl: "https://api.example.org",
		endpointId: nativeEndpoint.endpointId,
	});
	expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ apiKey: "fixture-local" }));
	expect(invoke).toHaveBeenCalled();
});

test("existing device-first routes keep their order, switches and private model metadata on rediscovery", async () => {
	actions.save.mockClear();
	actions.discoverModels.mockClear();
	const existing: Provider = {
		...provider,
		origin: "device",
		transports: ["device", "cloud"],
		deviceId: remote.id,
		endpointId: remoteEndpoint.endpointId,
		models: ["m1"],
		disabledModels: ["m2"],
		metadata: { m1: { note: "project" }, m2: { name: "Manual" } },
	};
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ProviderEditor
				provider={existing}
				devices={[{ ...remote, modelEndpoints: [remoteEndpoint] }]}
				onDone={() => {}}
			/>
		</I18nextProvider>,
	);
	expect(screen.getByText("Device → cloud")).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "Get models" }));
	await waitFor(() =>
		expect(actions.discoverModels).toHaveBeenCalledWith({
			origin: "device",
			deviceId: remote.id,
			endpointId: remoteEndpoint.endpointId,
			protocol: "openai-chat",
		}),
	);
	fireEvent.click(await screen.findByRole("button", { name: "Apply" }));
	fireEvent.click(screen.getAllByRole("button", { name: "Advanced" })[0] as HTMLElement);
	expect(screen.getByDisplayValue("project")).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
	fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Edited" } });
	fireEvent.click(screen.getByRole("button", { name: "Save" }));
	await waitFor(() => expect(actions.save).toHaveBeenCalled());
	expect(actions.save.mock.calls[0]?.[1]).toMatchObject({
		baseUrl: provider.baseUrl,
		models: ["m1"],
		disabledModels: ["m2"],
		metadata: { m2: { name: "Manual" } },
		transports: ["device", "cloud"],
	});
	expect(actions.save.mock.calls[0]?.[1]).not.toHaveProperty("apiKey");
});

test("device headers share the advanced card, reopen for validation and pass X-Realm on registration", async () => {
	const invoke = startLocal({ native: true });
	const toggle = screen.getByRole("button", { name: "Advanced settings" });
	expect(toggle).toHaveAttribute("aria-expanded", "true");
	expect(screen.getByText("Custom headers")).toBeVisible();
	fireEvent.click(toggle);
	expect(toggle).toHaveAttribute("aria-expanded", "false");
	expect(screen.queryByText("Custom headers")).toBeNull();

	fireEvent.click(toggle);
	expect(toggle).toHaveAttribute("aria-expanded", "true");
	expect(screen.getByText("Custom headers")).toBeVisible();

	fireEvent.change(screen.getByRole("textbox", { name: "Request URL" }), {
		target: { value: "http://127.0.0.1:8788/v1" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Add header" }));
	fireEvent.change(screen.getByRole("textbox", { name: "Header name" }), { target: { value: "Authorization" } });
	fireEvent.change(screen.getByRole("textbox", { name: "Header value" }), { target: { value: "Bearer nope" } });
	fireEvent.click(toggle);
	fireEvent.click(screen.getByRole("button", { name: "Get models" }));
	expect(screen.getByRole("alert")).toHaveTextContent(/Invalid header or reserved name/);
	expect(toggle).toHaveAttribute("aria-expanded", "true");
	fireEvent.click(toggle);
	fireEvent.click(screen.getByRole("button", { name: "Save" }));
	expect(toggle).toHaveAttribute("aria-expanded", "true");
	expect(screen.getByRole("alert")).toHaveTextContent(/Invalid header or reserved name/);
	expect(invoke).not.toHaveBeenCalled();

	fireEvent.change(screen.getByRole("textbox", { name: "Header name" }), { target: { value: "X-Realm" } });
	fireEvent.change(screen.getByRole("textbox", { name: "Header value" }), { target: { value: "intl" } });
	fireEvent.click(screen.getByRole("button", { name: "Get models" }));
	await waitFor(() =>
		expect(invoke).toHaveBeenCalledExactlyOnceWith({
			deviceId: myDevice.id,
			baseUrl: "http://127.0.0.1:8788/v1",
			label: "Local model",
			protocol: "openai-chat",
			headers: { "X-Realm": "intl" },
		}),
	);
});
