// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryStorage } from "@yonder/ui-data";
import { expect, test } from "vitest";
import { meetingPhotoId, PhotoRotations, PhotoThumbnail, photoRotations, usePhotoRotation } from "./photo-rotation.tsx";

function Viewer({ id }: { id: string }) {
	const { turns, rotate } = usePhotoRotation(id);
	return (
		<button type="button" onClick={rotate}>
			{turns}
		</button>
	);
}

test("turns survive reopening and stay scoped to account and resource, four turns clear the override", () => {
	const storage = createMemoryStorage();
	function page(owner: string, id: string) {
		return (
			<PhotoRotations.Provider value={photoRotations(storage, owner)}>
				<Viewer id={id} />
				<Viewer id="other" />
				<PhotoThumbnail src="blob:thumb" photoId={id} alt="tile" />
			</PhotoRotations.Provider>
		);
	}
	const local = meetingPhotoId("photo-1");
	const { rerender } = render(page("me", local));
	const current = () => screen.getAllByRole("button")[0] as HTMLButtonElement;
	fireEvent.click(current());
	fireEvent.click(current());
	expect(screen.getByRole("img").style.rotate).toBe("180deg");
	expect(screen.getByText("0")).toBeTruthy();
	rerender(page("me", "photo-1"));
	expect(current().textContent).toBe("0");
	rerender(page("another", local));
	expect(current().textContent).toBe("0");
	rerender(page("me", meetingPhotoId("photo-1")));
	expect(current().textContent).toBe("2");
	fireEvent.click(current());
	fireEvent.click(current());
	expect(current().textContent).toBe("0");
	expect(storage.keys?.("")).toEqual([]);
});
test("URL-only previews rotate in memory and never write the URL", () => {
	const storage = createMemoryStorage();
	render(
		<PhotoRotations.Provider value={photoRotations(storage, "me")}>
			<Viewer id="https://example.test/photo?signature=private" />
		</PhotoRotations.Provider>,
	);
	fireEvent.click(screen.getByText("0"));
	expect(screen.getByText("1")).toBeTruthy();
	expect(storage.keys?.("")).toEqual([]);
});
