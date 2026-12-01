// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { checkPreviewImage, savePreviewImage } from "../lib/image-preview-download.ts";
import { ImagePreviewDownload } from "./image-preview-download.tsx";

vi.mock("../lib/image-preview-download.ts", () => ({
	checkPreviewImage: vi.fn(),
	savePreviewImage: vi.fn(),
}));

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ i18n: { resolvedLanguage: "en" } }),
}));

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.useRealTimers();
});

it("confirms a save, offers Finder and a second copy, then restores Download when that copy disappears", async () => {
	vi.useFakeTimers();
	const first = { name: "snow.png", inode: "100" };
	const second = { name: "snow (1).png", inode: "101" };
	vi.mocked(savePreviewImage).mockResolvedValueOnce(first).mockResolvedValueOnce(second);
	vi.mocked(checkPreviewImage).mockResolvedValue(true);
	const file = { id: "snow", name: first.name, mimeType: "image/png", blob: new Blob(["image"]) };
	render(<ImagePreviewDownload file={file} />);

	await act(async () => fireEvent.click(screen.getByRole("button", { name: "Download original" })));
	expect(screen.getByRole("status", { name: "Saved successfully" })).toBeTruthy();
	act(() => vi.advanceTimersByTime(2_999));
	expect(screen.queryByRole("button", { name: "Saved file actions" })).toBeNull();
	act(() => vi.advanceTimersByTime(1));

	fireEvent.click(screen.getByRole("button", { name: "Saved file actions" }));
	await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Show in Finder" })));
	expect(checkPreviewImage).toHaveBeenCalledWith(first, true);

	fireEvent.click(screen.getByRole("button", { name: "Saved file actions" }));
	await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Download again" })));
	expect(savePreviewImage).toHaveBeenCalledTimes(2);
	expect(checkPreviewImage).toHaveBeenCalledWith(second);
	act(() => vi.advanceTimersByTime(3_000));

	vi.mocked(checkPreviewImage).mockResolvedValue(false);
	await act(async () => fireEvent.focus(window));
	expect(screen.getByRole("button", { name: "Download original" })).toBeTruthy();
	expect(localStorage.getItem("yonder:image-preview-download:snow")).toBeNull();
});
