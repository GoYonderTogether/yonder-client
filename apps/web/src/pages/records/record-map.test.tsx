// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { type RecordMapRequest, wgs84ToGcj02 } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { useState } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { RecordMap } from "./record-map.tsx";
import type { Camera } from "./record-map-projection.ts";

const api = vi.hoisted(() => ({
	recordMap: vi.fn(async (req: RecordMapRequest) => ({
		...req,
		centerGcj02: wgs84ToGcj02(req.center),
		image: "data:image/png;base64,AAAA",
	})),
}));
vi.mock("@yonder/ui-data", () => ({ useApi: () => api }));
const i18n = createI18n("zh-CN");
const center = { lat: 30.25, lng: 120.15 };
const start = { center, zoom: 15 };
const change = vi.fn<(camera: Camera, picked: boolean) => void>();
function MapView({ gps = false }: { gps?: boolean }) {
	const [camera, setCamera] = useState(start);
	return (
		<I18nextProvider i18n={i18n}>
			<RecordMap
				camera={camera}
				access={{ online: true, ask: vi.fn(), disable: vi.fn(), button: <></> }}
				currentLocation={gps ? center : undefined}
				onChange={(next, picked) => {
					change(next, picked);
					setCamera(next);
				}}
			/>
		</I18nextProvider>
	);
}
async function loaded(gps = false) {
	const { container } = render(<MapView gps={gps} />);
	const plane = container.querySelector(".record-map-plane") as HTMLElement;
	const hit = container.querySelector(".record-map-hit") as HTMLButtonElement;
	const image = await waitFor(() => {
		const img = container.querySelector(".record-map-image");
		expect(img).toBeTruthy();
		return img as HTMLImageElement;
	});
	return { plane, hit, image };
}
const contact = (pointerId: number, clientX: number) => ({
	pointerId,
	clientX,
	clientY: 150,
	button: 0,
	pointerType: "touch",
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});
test("drag previews the map under the pin, keeps GPS separate and only requests the released center", async () => {
	const { hit, image, plane } = await loaded(true);
	const dot = plane.querySelector(".record-map-current") as HTMLElement;
	expect(dot.style.left).toBe("190px");
	fireEvent.pointerDown(hit, contact(1, 190));
	fireEvent.pointerMove(hit, contact(1, 220));
	expect(Number.parseFloat(dot.style.left)).toBeCloseTo(220, 2);
	expect(Number.parseFloat(image.style.left)).toBeCloseTo(220, 2);
	expect(plane.querySelector(".record-map-center")).toHaveAttribute("data-moving", "true");
	expect(change).not.toHaveBeenCalled();
	expect(api.recordMap).toHaveBeenCalledOnce();
	fireEvent.pointerUp(hit, contact(1, 225));
	expect(change).toHaveBeenCalledOnce();
	const result = change.mock.calls[0];
	if (!result) throw new Error("missing map selection");
	const [next, picked] = result;
	expect(picked).toBe(true);
	expect(next.center.lng).toBeLessThan(center.lng);
	expect(plane.querySelector(".record-map-center")).not.toHaveAttribute("data-moving");
	await waitFor(() => expect(api.recordMap).toHaveBeenCalledTimes(2));
	expect(api.recordMap.mock.calls[1]?.[0].center).toEqual(next.center);
});
test("two fingers zoom around the same pin, discarding initial drift and the remaining finger", async () => {
	const { hit, image, plane } = await loaded();
	expect(plane.querySelector(".record-map-current")).toBeNull();
	fireEvent.pointerDown(hit, contact(1, 100));
	fireEvent.pointerMove(hit, contact(1, 110));
	fireEvent.pointerDown(hit, contact(2, 210));
	fireEvent.pointerMove(hit, contact(2, 280));
	expect(Number.parseFloat(image.style.width)).toBeCloseTo(380 * 1.7, 1);
	expect(change).not.toHaveBeenCalled();
	fireEvent.pointerUp(hit, contact(2, 280));
	fireEvent.pointerMove(hit, contact(1, 146));
	fireEvent.pointerUp(hit, contact(1, 146));
	expect(change).toHaveBeenCalledOnce();
	expect(change).toHaveBeenCalledWith({ center, zoom: 16 }, false);
});
test("cancelled gestures and clicks outside a stale bitmap do not pick locations", async () => {
	const { hit, image, plane } = await loaded();
	fireEvent.pointerDown(hit, contact(1, 190));
	fireEvent.pointerMove(hit, contact(1, 220));
	fireEvent.pointerCancel(hit, contact(1, 220));
	expect(plane.querySelector(".record-map-center")).not.toHaveAttribute("data-moving");
	vi.spyOn(plane, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 380, 300));
	vi.spyOn(image, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 280, 300));
	fireEvent.pointerDown(hit, contact(2, 310));
	fireEvent.pointerUp(hit, contact(2, 310));
	expect(change).not.toHaveBeenCalled();
	fireEvent.pointerDown(hit, contact(3, 230));
	fireEvent.pointerUp(hit, contact(3, 230));
	expect(change).toHaveBeenCalledOnce();
});
