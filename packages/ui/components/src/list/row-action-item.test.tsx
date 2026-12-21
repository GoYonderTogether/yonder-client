// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ConversationRow, ListRow, type RowAction } from "@yonder/ui-components";
import { expect, test, vi } from "vitest";

test("opens row context menu at the pointer for both conversation and generic rows", () => {
	const onOpen = vi.fn();
	const onDelete = vi.fn();
	const actions: RowAction[] = [{ label: "Delete", icon: <svg />, onSelect: onDelete, tone: "danger" }];
	vi.useFakeTimers();
	try {
		render(
			<ul>
				<ConversationRow title="Group" leading={null} onClick={onOpen} actions={actions} />
				<ListRow title="Task" onClick={onOpen} actions={actions} />
				<ListRow title="Plain" onClick={onOpen} />
			</ul>,
		);
		const group = screen.getByRole("button", { name: "Group" });
		const task = screen.getByRole("button", { name: "Task" });
		const plain = screen.getByRole("button", { name: "Plain" });
		const point = { pointerType: "touch", pointerId: 1, isPrimary: true, button: 0, clientX: 200, clientY: 100 };

		fireEvent.contextMenu(group, { clientX: 140, clientY: 80 });
		expect(screen.getByRole("menu", { name: "Group" })).toHaveStyle({ left: "140px", top: "80px" });
		const deleteGroupItem = screen.getByRole("menuitem", { name: "Delete" });
		expect(deleteGroupItem).toHaveFocus();
		fireEvent.keyDown(deleteGroupItem, { key: "Escape" });
		expect(group).toHaveFocus();
		expect(screen.queryByRole("menu")).not.toBeInTheDocument();

		fireEvent.pointerDown(group, point);
		act(() => vi.advanceTimersByTime(500));
		fireEvent.pointerMove(group, { ...point, clientX: 130 });
		fireEvent.pointerUp(group, { ...point, clientX: 130 });
		expect(fireEvent.mouseDown(group, { detail: 1 })).toBe(false);
		fireEvent.click(group, { detail: 1 });
		expect(group).toHaveAttribute("aria-expanded", "true");
		expect(screen.getByRole("menu", { name: "Group" })).toHaveStyle({ left: "200px", top: "100px" });
		expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveFocus();
		expect(onOpen).not.toHaveBeenCalled();
		expect(onDelete).not.toHaveBeenCalled();

		// Moving or cancelling during press cancels long-press and dismisses the open menu on outside pointerDown.
		fireEvent.pointerDown(task, point);
		fireEvent.pointerMove(task, { ...point, clientY: 140 });
		fireEvent.pointerCancel(task, { ...point, clientY: 140 });
		act(() => vi.advanceTimersByTime(500));
		expect(group).toHaveAttribute("aria-expanded", "false");
		expect(task).toHaveAttribute("aria-expanded", "false");
		expect(screen.queryByRole("menu")).not.toBeInTheDocument();

		// Generic ListRow also opens the context menu on long-press and selects actions without firing onOpen.
		fireEvent.pointerDown(task, point);
		act(() => vi.advanceTimersByTime(500));
		fireEvent.pointerUp(task, point);
		expect(fireEvent.mouseDown(task, { detail: 1 })).toBe(false);
		fireEvent.click(task, { detail: 1 });
		expect(task).toHaveAttribute("aria-expanded", "true");
		expect(screen.getByRole("menu", { name: "Task" })).toHaveStyle({ left: "200px", top: "100px" });
		expect(onOpen).not.toHaveBeenCalled();
		expect(onDelete).not.toHaveBeenCalled();

		const deleteTaskItem = screen.getByRole("menuitem", { name: "Delete" });
		fireEvent.pointerDown(deleteTaskItem, point);
		fireEvent.click(deleteTaskItem, { detail: 1 });
		expect(onDelete).toHaveBeenCalledOnce();
		expect(task).toHaveAttribute("aria-expanded", "false");
		expect(screen.queryByRole("menu")).not.toBeInTheDocument();

		// Normal tap still triggers onOpen.
		fireEvent.pointerDown(task, point);
		fireEvent.pointerUp(task, point);
		fireEvent.click(task, { detail: 1 });
		expect(onOpen).toHaveBeenCalledOnce();

		// Keyboard Shift+F10 opens the menu and Escape restores focus to the row.
		fireEvent.keyDown(task, { key: "F10", shiftKey: true });
		const keyboardItem = screen.getByRole("menuitem", { name: "Delete" });
		expect(keyboardItem).toHaveFocus();
		fireEvent.keyDown(keyboardItem, { key: "Escape" });
		expect(task).toHaveFocus();
		expect(task).toHaveAttribute("aria-expanded", "false");

		// Rows without actions never open a menu.
		expect(plain).not.toHaveAttribute("aria-haspopup");
		fireEvent.contextMenu(plain, { clientX: 120, clientY: 60 });
		fireEvent.pointerDown(plain, point);
		act(() => vi.advanceTimersByTime(500));
		expect(screen.queryByRole("menu")).not.toBeInTheDocument();
	} finally {
		vi.useRealTimers();
	}
});

test("horizontal movement cancels long-press without opening a menu or triggering a click", () => {
	const onOpen = vi.fn();
	const select = vi.fn();
	vi.useFakeTimers();
	try {
		render(
			<ul>
				<ListRow title="Task" onClick={onOpen} actions={[{ label: "Rename", icon: <svg />, onSelect: select }]} />
			</ul>,
		);
		const task = screen.getByRole("button", { name: "Task" });
		const point = { pointerType: "touch", pointerId: 1, isPrimary: true, button: 0, clientX: 200, clientY: 100 };

		fireEvent.pointerDown(task, point);
		fireEvent.pointerMove(task, { ...point, clientX: 130 });
		act(() => vi.advanceTimersByTime(500));
		fireEvent.pointerUp(task, { ...point, clientX: 130 });
		fireEvent.click(task, { detail: 1 });
		expect(task).toHaveAttribute("aria-expanded", "false");
		expect(screen.queryByRole("menu")).not.toBeInTheDocument();
		expect(onOpen).not.toHaveBeenCalled();
		expect(select).not.toHaveBeenCalled();
	} finally {
		vi.useRealTimers();
	}
});
