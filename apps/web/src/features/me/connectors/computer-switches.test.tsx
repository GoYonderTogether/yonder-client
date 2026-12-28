// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { adapter, base, both, show, showDirectory, state } from "./connectors-section.fixtures.tsx";

const control = {
	...base,
	id: "computer",
	connectorId: "computer-control" as const,
	capabilities: { fileTools: true, terminal: true, desktop: true, browser: true },
};
function row(name: string) {
	return screen.getByRole("switch", { name: new RegExp(name) });
}
function deferred<T>() {
	let resolve: (value: T) => void = () => {};
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

test("reversing a close immediately blocks only the local tools and makes no net change", async () => {
	state.instances = [base, control];
	const release = vi.fn();
	const suspend = vi.fn(() => release);
	const native = { ...adapter(), suspend };
	show(native);
	const files = row("Computer files");
	fireEvent.click(files);
	expect(files).not.toBeChecked();
	expect(suspend).toHaveBeenCalledExactlyOnceWith("fileTools");
	for (const other of ["Browser control", "Desktop control", "Terminal"]) {
		expect(row(other)).toBeChecked();
		expect(row(other)).toBeEnabled();
	}
	fireEvent.click(files);
	expect(files).toBeChecked();
	await waitFor(() => expect(release).toHaveBeenCalledOnce());
	expect(state.update).not.toHaveBeenCalled();
	expect(state.remove).not.toHaveBeenCalled();
	expect(state.create).not.toHaveBeenCalled();
	expect(native.revoke).not.toHaveBeenCalled();
	expect(native.authorize).not.toHaveBeenCalled();
});

test("rapid taps while saving another bit use the latest revision and only the last intent", async () => {
	state.instances = [base, control];
	const saved = deferred<typeof control>();
	const first = { ...control, revision: 2, capabilities: { ...control.capabilities, terminal: false } };
	state.update.mockReturnValueOnce(saved.promise).mockResolvedValueOnce({
		...first,
		revision: 3,
		capabilities: { ...first.capabilities, desktop: false },
	});
	const native = adapter();
	const refresh = show(native);
	const order = screen.getAllByRole("switch");
	fireEvent.click(row("Terminal"));
	await waitFor(() => expect(state.update).toHaveBeenCalledOnce());
	for (let n = 0; n < 5; n++) fireEvent.click(row("Desktop control"));
	expect(row("Desktop control")).not.toBeChecked();
	expect(row("Terminal")).not.toBeChecked();
	expect(row("Browser control")).toBeChecked();
	expect(row("Computer files")).toBeChecked();
	refresh(native);
	expect(row("Terminal")).not.toBeChecked();
	expect(screen.getAllByRole("switch")).toEqual(order);
	await act(async () => saved.resolve(first));
	expect(state.update).toHaveBeenCalledTimes(2);
	expect(state.update).toHaveBeenLastCalledWith({
		id: control.id,
		expectedRevision: 2,
		capabilities: { ...control.capabilities, terminal: false, desktop: false },
	});
	expect(state.remove).not.toHaveBeenCalled();
});

test("an earlier refresh finishing during a second refresh cannot clear the later intent", async () => {
	state.instances = [base, control];
	const a = deferred<void>();
	const b = deferred<void>();
	state.refetch.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
	state.update.mockImplementation(async ({ capabilities, expectedRevision }) => ({
		...control,
		capabilities,
		revision: expectedRevision + 1,
	}));
	const native = adapter();
	const refresh = show(native);
	fireEvent.click(row("Terminal"));
	await waitFor(() => expect(state.refetch).toHaveBeenCalledOnce());
	fireEvent.click(row("Desktop control"));
	await waitFor(() => expect(state.refetch).toHaveBeenCalledTimes(2));
	await act(async () => a.resolve());
	expect(row("Desktop control")).not.toBeChecked();
	expect(row("Terminal")).not.toBeChecked();
	state.instances = [
		base,
		{
			...control,
			revision: 3,
			capabilities: {
				...control.capabilities,
				terminal: false,
				desktop: false,
			},
		},
	];
	refresh(native);
	await act(async () => b.resolve());
	expect(row("Desktop control")).not.toBeChecked();
	state.instances = [base, { ...control, revision: 4 }];
	refresh(native);
	expect(row("Desktop control")).toBeChecked();
});

test("a close during first authorization also blocks a not-yet-issued local receipt", async () => {
	const saved = deferred<typeof control>();
	const release = vi.fn();
	const suspend = vi.fn(() => release);
	state.create.mockReturnValueOnce(saved.promise);
	show({ ...adapter(), suspend });
	fireEvent.click(row("Terminal"));
	await waitFor(() => expect(state.create).toHaveBeenCalledOnce());
	fireEvent.click(row("Terminal"));
	expect(suspend).toHaveBeenCalledExactlyOnceWith("terminal");
	expect(row("Terminal")).not.toBeChecked();
	await act(async () => saved.resolve({ ...control, capabilities: { ...base.capabilities, terminal: true } }));
	expect(state.remove).toHaveBeenCalledExactlyOnceWith(control.id);
	expect(release).toHaveBeenCalledOnce();
});

test("undo while a read-only removal is in flight never adds write access", async () => {
	state.instances = [base];
	const removed = deferred<void>();
	state.remove.mockReturnValueOnce(removed.promise);
	show(adapter());
	fireEvent.click(row("Computer files"));
	await waitFor(() => expect(state.remove).toHaveBeenCalledOnce());
	fireEvent.click(row("Computer files"));
	await act(async () => removed.resolve());
	expect(state.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ connectorId: "local-files" }));
	expect(state.update).not.toHaveBeenCalled();
});

test("a failed close restores its row and leaves another queued switch operational", async () => {
	state.instances = [base, control];
	state.update.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({
		...control,
		revision: 2,
		capabilities: { ...control.capabilities, browser: false },
	});
	const release = vi.fn();
	show({ ...adapter(), suspend: () => release });
	fireEvent.click(row("Terminal"));
	fireEvent.click(row("Browser control"));
	const alert = await screen.findByRole("alert");
	expect(alert).toHaveTextContent(/Terminal/);
	expect(row("Desktop control").compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	expect(row("Terminal")).toBeChecked();
	expect(row("Terminal")).toBeEnabled();
	expect(state.update).toHaveBeenLastCalledWith({
		id: control.id,
		expectedRevision: 1,
		capabilities: { ...control.capabilities, browser: false },
	});
	expect(release).toHaveBeenCalledTimes(2);
});

test("a permission change does not reorder the system list", () => {
	const native = adapter();
	const rerender = showDirectory(native);
	fireEvent.click(screen.getByRole("radio", { name: "System" }));
	const labels = () =>
		screen.getAllByRole("button").map((item) => item.getAttribute("aria-label")?.split(" · ").at(-1));
	const before = labels();
	state.instances = [{ ...control, capabilities: { ...base.capabilities, browser: true } }];
	rerender(native);
	expect(labels()).toEqual(before);
	state.instances = both;
	rerender(native);
	expect(labels()).toEqual(before);
});

test("computer file failures are announced after the four controls, outside each switch", async () => {
	state.instances = [base, control];
	state.update.mockRejectedValueOnce(new Error("offline"));
	show(adapter());
	fireEvent.click(row("Computer files"));
	const alert = await screen.findByRole("alert");
	expect(alert).toHaveTextContent(/Computer files/);
	for (const name of ["Computer files", "Terminal", "Browser control", "Desktop control"]) {
		const item = row(name).closest("li");
		expect(item).not.toContainElement(alert);
		expect(item?.compareDocumentPosition(alert)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
	}
});
