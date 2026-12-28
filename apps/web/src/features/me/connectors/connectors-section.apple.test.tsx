// @vitest-environment jsdom

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ConnectorDefinition, ConnectorId, ConnectorInstance } from "@yonder/protocol";
import { expect, test, vi } from "vitest";
import { adapter, base, firstDevice, show, state } from "./connectors-section.fixtures.tsx";

const APPLE_CONNECTORS = [
	["apple-contacts", "Apple Contacts"],
	["apple-reminders", "Apple Reminders"],
	["apple-notes", "Apple Notes"],
	["apple-music", "Apple Music"],
	["apple-mail", "Apple Mail"],
] as const;

function setupApple(platform: "macos" | "ios" = "macos") {
	state.devices = [{ ...firstDevice, platform, name: platform === "macos" ? "Mac" : "iPhone" }];
	state.catalog = APPLE_CONNECTORS.flatMap(([id, name]): ConnectorDefinition[] => {
		const definition: ConnectorDefinition = { id, name, description: name, kind: "device", platforms: [platform] };
		return [{ ...definition, id: `${id}-write` }, definition];
	});
	state.create.mockImplementation(async (body) => ({ ...base, ...body, id: `con_${body.connectorId}` }));
	return { ...adapter(), supports: () => true, prepare: vi.fn().mockResolvedValue("granted") };
}

function appleGrant(connectorId: ConnectorId): ConnectorInstance {
	return { ...base, id: `con_${connectorId}`, connectorId, deviceName: "Mac" };
}

function openApple(name: string, status = "Connect") {
	fireEvent.click(screen.getByRole("button", { name: `${status} · ${name}` }));
	return within(screen.getByRole("dialog", { name }));
}

test("five Apple read/write pairs each use one card and one switch that connects both scopes", async () => {
	const native = setupApple();
	native.prepare.mockImplementation(async () => {
		expect(state.create).not.toHaveBeenCalled();
		return "granted";
	});
	show(native);
	for (const [, name] of APPLE_CONNECTORS)
		expect(screen.getAllByRole("button", { name: `Connect · ${name}` })).toHaveLength(1);
	expect(screen.queryByRole("button", { name: /Connect · (Edit|Process|Control) Apple/ })).toBeNull();
	const dialog = openApple("Apple Reminders");
	expect(dialog.getAllByRole("switch")).toHaveLength(1);
	expect(dialog.queryByRole("button", { name: "Connect" })).toBeNull();
	fireEvent.click(dialog.getByRole("switch", { name: /Mac/ }));
	await waitFor(() => expect(native.authorize).toHaveBeenCalledTimes(2));
	expect(native.prepare.mock.calls).toEqual([["apple-reminders"], ["apple-reminders-write"]]);
	expect(state.create.mock.calls.map(([body]) => body.connectorId)).toEqual([
		"apple-reminders",
		"apple-reminders-write",
	]);
});

test.each([
	[["apple-reminders"], "Partially connected"],
	[["apple-reminders", "apple-reminders-write"], "Connected"],
] as const)("switching off %j revokes exactly the scopes already granted", async (ids, status) => {
	const native = setupApple();
	state.instances = ids.map(appleGrant);
	show(native);
	const dialog = openApple("Apple Reminders", status);
	const access = dialog.getByRole("switch", { name: /Mac/ });
	expect(access).toBeChecked();
	if (ids.length === 1) expect(dialog.getByText(/Partially connected/)).toBeVisible();
	expect(state.create).not.toHaveBeenCalled();
	fireEvent.click(access);
	await waitFor(() => expect(state.remove.mock.calls).toEqual(ids.map((id) => [`con_${id}`])));
	expect(native.prepare).not.toHaveBeenCalled();
	expect(state.create).not.toHaveBeenCalled();
	expect(vi.mocked(native.revoke).mock.calls).toEqual(ids.map((id) => [`con_${id}`, id]));
});

test("the same open Reminders panel resumes the explicit connect upon seeing system access restored", async () => {
	const native = {
		...setupApple(),
		prepare: vi.fn().mockRejectedValueOnce(new Error("permission_denied")).mockResolvedValue("granted"),
		openPermissionSettings: vi.fn().mockResolvedValue(undefined),
	};
	const rerender = show({ ...native, permissionStatus: () => "denied" });
	const dialog = openApple("Apple Reminders");
	fireEvent.click(dialog.getByRole("switch", { name: /Mac/ }));
	expect(await dialog.findByRole("alert")).toBeVisible();
	fireEvent.click(dialog.getByRole("button", { name: "Open System Settings" }));
	expect(native.openPermissionSettings).toHaveBeenCalledWith("apple-reminders");
	expect(state.create).not.toHaveBeenCalled();
	rerender({ ...native, permissionStatus: () => "granted" });
	await waitFor(() => expect(native.authorize).toHaveBeenCalledTimes(2));
	expect(dialog.queryByRole("alert")).toBeNull();
	expect(native.prepare).toHaveBeenCalledTimes(3);
});

test("limited iOS Contacts access enables reading without asking for its restricted write scope", async () => {
	const native = setupApple("ios");
	native.prepare.mockResolvedValueOnce("limited");
	show(native);
	const dialog = openApple("Apple Contacts");
	fireEvent.click(dialog.getByRole("switch", { name: /iPhone/ }));
	await waitFor(() => expect(native.authorize).toHaveBeenCalledOnce());
	expect(native.prepare.mock.calls).toEqual([["apple-contacts"]]);
	expect(state.create.mock.calls.map(([body]) => body.connectorId)).toEqual(["apple-contacts"]);
});

test("a later failed write grant does not delete a successfully authorized read grant", async () => {
	const native = setupApple();
	vi.mocked(native.authorize).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("store_failed"));
	show(native);
	fireEvent.click(openApple("Apple Reminders").getByRole("switch", { name: /Mac/ }));
	await waitFor(() => expect(state.remove).toHaveBeenCalledOnce());
	expect(state.remove).toHaveBeenCalledWith("con_apple-reminders-write");
	expect(native.revoke).toHaveBeenCalledWith("con_apple-reminders-write", "apple-reminders-write");
});

test("a legacy write-only grant does not offer the read-only try action", () => {
	const native = setupApple();
	state.instances = [appleGrant("apple-reminders-write")];
	show(native, vi.fn());
	const dialog = openApple("Apple Reminders", "Partially connected");
	expect(dialog.getByRole("button", { name: "Try it" })).toBeDisabled();
});

test("iOS Reminders permission denial shows EventKit restart guidance and keeps Settings action", async () => {
	const native = {
		...setupApple("ios"),
		prepare: vi.fn().mockRejectedValueOnce(new Error("permission_denied")).mockResolvedValue("granted"),
		openPermissionSettings: vi.fn().mockResolvedValue(undefined),
	};
	const rerender = show({ ...native, permissionStatus: () => "denied" });
	const dialog = openApple("Apple Reminders");
	fireEvent.click(dialog.getByRole("switch", { name: /iPhone/ }));
	const alert = await dialog.findByRole("alert");
	expect(alert).toHaveTextContent(/quit and reopen Yonder/i);
	fireEvent.click(dialog.getByRole("button", { name: "Open System Settings" }));
	expect(native.openPermissionSettings).toHaveBeenCalledWith("apple-reminders");
	rerender({ ...native, permissionStatus: () => "granted" });
	await waitFor(() => expect(native.authorize).toHaveBeenCalledTimes(2));
	expect(dialog.queryByRole("alert")).toBeNull();
});

test.each([
	["apple-photos", "ios", "Apple Photos"],
	["android-photos", "android", "Android Photos"],
] as const)("limited %s reports only the selected photos in both views", (id, platform, name) => {
	state.devices = [{ ...firstDevice, platform, name: "Phone" }];
	state.catalog = [{ id, name, description: name, kind: "device", platforms: [platform] }];
	state.instances = [{ ...base, connectorId: id, accessMode: "limited" }];
	show({ ...adapter(), supports: () => true });
	expect(screen.getByText("Selected photos only")).toBeVisible();
	const dialog = openApple(name, "Selected photos only");
	expect(dialog.getByText(/Selected photos only/)).toBeVisible();
	expect(dialog.getByRole("switch")).toBeChecked();
	expect(state.create).not.toHaveBeenCalled();
});

test.each([
	["apple-reminders", "This device allows reading only."],
	["apple-reminders-write", "This device allows confirmed changes only, without read access."],
] as const)("the card and panel describe only %s on the selected device", (id, description) => {
	const native = setupApple();
	state.devices.push({ ...firstDevice, id: "dev_other", platform: "macos", name: "Other", current: false });
	state.instances = [
		appleGrant(id),
		...(["apple-reminders", "apple-reminders-write"] as const).map((connectorId) => ({
			...appleGrant(connectorId),
			deviceId: "dev_other",
			currentDevice: false,
			id: `other_${connectorId}`,
		})),
	];
	show(native);
	const card = screen.getByRole("button", { name: "Partially connected · Apple Reminders" });
	expect(within(card).getByText(description)).toBeVisible();
	const dialog = openApple("Apple Reminders", "Partially connected");
	expect(dialog.getByText(description)).toBeVisible();
	expect(dialog.queryByText(/add, edit, and complete/)).toBeNull();
});

test("opening a card from a device filter excludes the other device's grants and controls", () => {
	const native = setupApple();
	state.devices.push({ ...firstDevice, id: "other", name: "Other Mac", platform: "macos", current: false });
	state.instances = [{ ...appleGrant("apple-reminders"), deviceId: "other", currentDevice: false }];
	show(native);
	fireEvent.click(screen.getByRole("button", { name: "Mac" }));
	const dialog = openApple("Apple Reminders");
	expect(dialog.getAllByRole("switch")).toHaveLength(1);
	expect(dialog.getByRole("switch")).not.toBeChecked();
	expect(dialog.queryByText("Other Mac")).toBeNull();
	expect(state.remove).not.toHaveBeenCalled();
});

test("single-member switch surfaces permission_denied errors instead of swallowing them", async () => {
	state.devices = [{ ...firstDevice, platform: "macos", name: "Mac" }];
	state.catalog = [
		{
			id: "apple-voice-memos",
			name: "Apple Voice Memos",
			description: "Voice Memos",
			kind: "device",
			platforms: ["macos"],
		},
	];
	const native = {
		...adapter(),
		supports: () => true,
		prepare: vi.fn().mockRejectedValueOnce(new Error("permission_denied")),
		openPermissionSettings: vi.fn().mockResolvedValue(undefined),
	};
	show(native);
	const dialog = openApple("Apple Voice Memos");
	fireEvent.click(dialog.getByRole("switch"));
	expect(await dialog.findByRole("alert")).toHaveTextContent(/Allow access for Yonder in System Settings/i);
	expect(dialog.getByRole("switch")).not.toBeChecked();
});

test("switch stays unchecked and shows waiting text while OS authorization is pending", async () => {
	const native = setupApple();
	const resolvers: Array<(value: "granted") => void> = [];
	native.prepare.mockImplementation(
		() =>
			new Promise<"granted">((resolve) => {
				resolvers.push(resolve);
			}),
	);
	show(native);
	const dialog = openApple("Apple Reminders");
	const sw = dialog.getByRole("switch", { name: /Mac/ });
	fireEvent.click(sw);
	expect(await dialog.findByText("Waiting for authorization…")).toBeVisible();
	expect(sw).not.toBeChecked();
	resolvers[0]?.("granted");
	await waitFor(() => expect(native.prepare).toHaveBeenCalledTimes(2));
	expect(sw).not.toBeChecked();
	resolvers[1]?.("granted");
	await waitFor(() => expect(native.authorize).toHaveBeenCalledTimes(2));
});

test("cancelling Voice Memos folder selection is swallowed without showing an error alert", async () => {
	state.devices = [{ ...firstDevice, platform: "macos", name: "Mac" }];
	state.catalog = [
		{
			id: "apple-voice-memos",
			name: "Apple Voice Memos",
			description: "Voice Memos",
			kind: "device",
			platforms: ["macos"],
		},
	];
	const native = {
		...adapter(),
		supports: () => true,
		prepare: vi.fn().mockRejectedValueOnce(new Error("cancelled")),
	};
	show(native);
	const dialog = openApple("Apple Voice Memos");
	fireEvent.click(dialog.getByRole("switch"));
	await waitFor(() => expect(native.prepare).toHaveBeenCalledWith("apple-voice-memos"));
	expect(dialog.queryByRole("alert")).toBeNull();
	expect(dialog.getByRole("switch")).not.toBeChecked();
});

test("a background iPhone does not ask to authorize an already granted pair again", () => {
	const native = setupApple("ios");
	state.instances = [appleGrant("apple-reminders"), appleGrant("apple-reminders-write")].map((item) => ({
		...item,
		status: "offline",
	}));
	show(native);
	const dialog = openApple("Apple Reminders", "Connected");
	expect(dialog.getByRole("switch")).toBeChecked();
	expect(dialog.queryByText(/Waiting for authorization/)).toBeNull();
});

const question = { cardId: "msg_origin", personId: "person_owner", conversationId: "chat_origin", version: 3 };
test.each(["apple-mail", "apple-reminders", "apple-music"] as const)(
	"opening a %s card binds only its own device and acknowledges after both local grants",
	async (id) => {
		const native = setupApple();
		state.devices.push({ ...firstDevice, platform: "macos", id: "other", current: false, name: "Other" });
		let finish = () => {};
		vi.mocked(native.authorize).mockImplementation(
			() =>
				new Promise<void>((resolve) => {
					finish = resolve;
				}),
		);
		show(native, undefined, id, firstDevice.id, undefined, false, question);
		const dialog = within(await screen.findByRole("dialog"));
		expect(dialog.queryByText("Other")).toBeNull();
		expect(state.answer).not.toHaveBeenCalled();
		fireEvent.click(dialog.getByRole("switch", { name: /Mac/ }));
		await waitFor(() => expect(native.authorize).toHaveBeenCalledOnce());
		expect(state.create.mock.calls.map(([body]) => body)).toEqual([
			expect.objectContaining({ deviceId: firstDevice.id, connectorId: id, settingCardId: question.cardId }),
		]);
		expect(native.prepare.mock.calls).toEqual([[id], [`${id}-write`]]);
		expect(state.answer).not.toHaveBeenCalled();
		finish();
		await waitFor(() => expect(native.authorize).toHaveBeenCalledTimes(2));
		expect(state.create.mock.calls[1]?.[0].connectorId).toBe(`${id}-write`);
		expect(state.create.mock.calls[1]?.[0].settingCardId).toBeUndefined();
		expect(state.answer).not.toHaveBeenCalled();
		finish();
		await waitFor(() => expect(state.answer).toHaveBeenCalledOnce());
		expect(state.question).toHaveBeenCalledWith(question.cardId, question.conversationId, question.personId);
		expect(state.answer).toHaveBeenCalledWith({
			version: 3,
			clientNonce: expect.any(String),
			action: "answer",
			answers: [{ questionId: "setting", optionIds: ["confirm"] }],
		});
	},
);
test("cancelled Apple access does not acknowledge, and reopening from settings drops the old card", async () => {
	const native = setupApple();
	native.prepare.mockRejectedValueOnce(new Error("permission_denied"));
	show(native, undefined, "apple-mail", firstDevice.id, undefined, false, question);
	const dialog = within(await screen.findByRole("dialog"));
	fireEvent.click(dialog.getByRole("switch", { name: /Mac/ }));
	await dialog.findByRole("alert");
	expect(state.create).not.toHaveBeenCalled();
	fireEvent.click(dialog.getByRole("button", { name: "Close" }));
	fireEvent.click(openApple("Apple Mail").getByRole("switch", { name: /Mac/ }));
	await waitFor(() => expect(state.create).toHaveBeenCalledTimes(2));
	for (const [body] of state.create.mock.calls) expect(body.settingCardId).toBeUndefined();
	expect(state.answer).not.toHaveBeenCalled();
});
test("server refusal of an expired or skipped card never retries without the binding", async () => {
	const native = setupApple();
	state.create.mockRejectedValueOnce(Object.assign(new Error("request_changed"), { code: "request_changed" }));
	show(native, undefined, "apple-mail", firstDevice.id, undefined, false, question);
	const dialog = within(await screen.findByRole("dialog"));
	fireEvent.click(dialog.getByRole("switch", { name: /Mac/ }));
	expect(await dialog.findByRole("alert")).toHaveTextContent("This card expired");
	expect(state.create).toHaveBeenCalledOnce();
	expect(native.authorize).not.toHaveBeenCalled();
	expect(state.answer).not.toHaveBeenCalled();
});
