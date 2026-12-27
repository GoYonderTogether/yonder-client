// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { setup } from "./local-files-runtime.mock.ts";
import { LocalFilesRuntime } from "./local-files-runtime.tsx";

const photos = {
	id: "con_photos",
	deviceId: setup.context.deviceId,
	connectorId: "apple-photos",
	scope: "device",
	capabilities: { fileTools: false, terminal: false, desktop: false, browser: false },
	revision: 2,
} as const;
const grants = [{ id: photos.id, revision: photos.revision, accessMode: "limited" }];
const calendar = { ...photos, id: "con_calendar", connectorId: "apple-calendar" } as const;
const reminders = { ...photos, id: "con_reminders", connectorId: "apple-reminders" } as const;
const upload = setup.data.api.uploadConnectorAttachment;
const jpeg = new File(["test"], "photo.jpg", { type: "image/jpeg" });
const attachment = { id: "att_photo", kind: "image", name: jpeg.name, mimeType: jpeg.type, size: jpeg.size };

function dispatch(id: string) {
	setup.event({
		type: "connector.command",
		eventId: `event_${id}`,
		at: new Date().toISOString(),
		command: {
			...photos,
			id,
			connectionId: photos.id,
			operation: "apple_photos_image",
			path: "",
			args: { id: "asset-a", edge: 512 },
			expiresAt: new Date(Date.now() + 15000).toISOString(),
		},
	});
}

function delayed<T>(value: T) {
	let release!: () => void;
	const promise = new Promise<T>((resolve) => {
		release = () => resolve(value);
	});
	return { promise, release };
}

async function mount(files = false, others: (typeof calendar | typeof reminders)[] = []) {
	vi.spyOn(document, "hasFocus").mockReturnValue(true);
	const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
	const ready = [...grants, ...others.map(({ id, revision }) => ({ id, revision, toolsVersion: 2 }))];
	setup.connections.set([photos, ...others]);
	setup.readyApple.mockResolvedValue(ready);
	setup.executeAppleFile.mockResolvedValue(jpeg);
	upload.mockResolvedValue(attachment);
	await act(async () => {
		render(<LocalFilesRuntime files={files} apple />);
	});
	expect(setup.realtime.send).toHaveBeenLastCalledWith({ type: "connector.ready", connections: ready });
	return (value: DocumentVisibilityState) => {
		visibility.mockReturnValue(value);
		document.dispatchEvent(new Event("visibilitychange"));
	};
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.clearAllMocks();
	setup.resetConnections();
	setup.account.current = setup.context;
});

test("a fast background round trip retires the old read and waits for a fresh grant and command", async () => {
	const visibility = await mount();
	const read = delayed(jpeg);
	setup.executeAppleFile.mockReturnValueOnce(read.promise);
	dispatch("old");
	dispatch("old");
	expect(setup.executeAppleFile).toHaveBeenCalledTimes(1);
	const resume = delayed(grants);
	setup.readyApple.mockReturnValueOnce(resume.promise);
	visibility("hidden");
	expect.soft(setup.realtime.send).toHaveBeenLastCalledWith({ type: "connector.ready", connections: [] });
	expect.soft(setup.cancelApple).toHaveBeenCalledWith("old");
	visibility("visible");
	await act(async () => {
		dispatch("early");
		read.release();
	});
	expect.soft(upload).not.toHaveBeenCalled();
	expect.soft(setup.executeAppleFile).toHaveBeenCalledTimes(1);
	expect.soft(setup.submit).not.toHaveBeenCalled();
	await act(async () => resume.release());
	expect(setup.realtime.send).toHaveBeenLastCalledWith({ type: "connector.ready", connections: grants });
	await act(async () => {
		dispatch("old");
		dispatch("early");
		dispatch("fresh");
	});
	expect(upload).toHaveBeenCalledTimes(1);
	expect(upload).toHaveBeenCalledWith("fresh", jpeg, expect.any(AbortSignal));
	expect(setup.submit).toHaveBeenCalledTimes(1);
	expect(setup.submit).toHaveBeenCalledWith("fresh", {
		ok: true,
		result: { kind: "apple_photos_image", id: "asset-a", attachment },
	});
	expect(setup.configureApple).not.toHaveBeenCalled();
});

test.each(["background", "cancel"] as const)(
	"%s aborts an in-flight upload and ignores its late receipt and replay",
	async (cause) => {
		const visibility = await mount();
		const transfer = delayed(attachment);
		upload.mockReturnValueOnce(transfer.promise);
		await act(async () => dispatch("sending"));
		const signal: AbortSignal = upload.mock.calls[0]?.[2];
		if (cause === "background") visibility("hidden");
		else
			setup.event({
				type: "connector.command.cancelled",
				eventId: "cancel",
				at: new Date().toISOString(),
				commandId: "sending",
			});
		expect.soft(signal.aborted).toBe(true);
		await act(async () => {
			if (cause === "background") visibility("visible");
			transfer.release();
		});
		await act(async () => dispatch("sending"));
		expect(upload).toHaveBeenCalledTimes(1);
		expect(setup.submit).not.toHaveBeenCalled();
	},
);

test("a submitted photo command stays retired only for this session", async () => {
	await mount();
	await act(async () => dispatch("done"));
	await act(async () => dispatch("done"));
	expect(upload).toHaveBeenCalledTimes(1);
	expect(setup.submit).toHaveBeenCalledTimes(1);
	await act(async () => {
		setup.account.current = { ...setup.context, sessionId: "ses_b" };
		setup.connections.set([photos]);
	});
	expect(setup.readyApple).toHaveBeenLastCalledWith(setup.account.current, [
		{ id: photos.id, revision: photos.revision },
	]);
	await act(async () => dispatch("done"));
	expect(setup.executeAppleFile).toHaveBeenCalledTimes(2);
	expect(upload).toHaveBeenCalledTimes(2);
});

test.each(["revoked", "removed", "revised"] as const)(
	"rapid background withdrawal preserves current grants but not a %s one",
	async (change) => {
		const visibility = await mount(false, [calendar, reminders]);
		// Keep the native refresh outstanding while the document becomes hidden.
		const blocked = delayed([]);
		setup.readyApple.mockReturnValue(blocked.promise);
		if (change === "revoked") setup.revoke(reminders.id);
		else
			await act(async () => {
				setup.connections.set(change === "removed" ? [calendar] : [photos, calendar, { ...reminders, revision: 3 }]);
			});
		visibility("hidden");
		expect(setup.realtime.send).toHaveBeenLastCalledWith({
			type: "connector.ready",
			connections: [{ id: calendar.id, revision: calendar.revision, toolsVersion: 2 }],
		});
		await act(async () => blocked.release());
	},
);

test("socket reconnect waits for a new ready snapshot and never reuses the disconnected command", async () => {
	await mount();
	const read = delayed(jpeg);
	setup.executeAppleFile.mockReturnValueOnce(read.promise);
	dispatch("offline");
	setup.status("closed");
	const resume = delayed(grants);
	setup.readyApple.mockReturnValueOnce(resume.promise);
	setup.status("open");
	await act(async () => {
		dispatch("early");
		read.release();
	});
	expect(upload).not.toHaveBeenCalled();
	expect(setup.submit).not.toHaveBeenCalled();
	await act(async () => resume.release());
	await act(async () => {
		dispatch("offline");
		dispatch("early");
		dispatch("online");
	});
	expect(upload).toHaveBeenCalledTimes(1);
	expect(upload).toHaveBeenCalledWith("online", jpeg, expect.any(AbortSignal));
});

test("desktop Apple reads are independent of window visibility", async () => {
	const visibility = await mount(true);
	const read = delayed(jpeg);
	setup.executeAppleFile.mockReturnValueOnce(read.promise);
	dispatch("desktop");
	visibility("hidden");
	await act(async () => read.release());
	expect(setup.cancelApple).not.toHaveBeenCalled();
	expect(upload).toHaveBeenCalledTimes(1);
	expect(setup.submit).toHaveBeenCalledTimes(1);
});
