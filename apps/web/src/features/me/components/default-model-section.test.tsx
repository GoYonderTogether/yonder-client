// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	defaultId: "mdl_standard" as string | null,
	setDefault: vi.fn(),
	isPending: false,
}));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useProviders: () => ({
		data: {
			platformModels: [
				{ id: "mdl_standard", name: "标准", enabled: true, isDefault: state.defaultId === "mdl_standard" },
				{ id: "mdl_light", name: "轻量", enabled: true, isDefault: false },
			],
			items: [
				{
					id: "prv_mine",
					scope: "user",
					name: "Mine",
					baseUrl: "https://x.example",
					protocol: "openai-chat",
					models: ["m"],
					enabled: true,
					keyConfigured: true,
					isDefault: state.defaultId === "prv_mine",
					origin: "cloud",
				},
			],
		},
	}),
	useProviderActions: () => ({ setDefault: { mutate: state.setDefault, isPending: state.isPending, isError: false } }),
}));

import { AppNoticeProvider } from "../../shared/notice.tsx";
import { FallbackModelSection } from "./scenes-section.tsx";

function show(locale: "en" | "zh-CN" = "en") {
	return render(
		<I18nextProvider i18n={createI18n(locale)}>
			<AppNoticeProvider>
				<FallbackModelSection />
			</AppNoticeProvider>
		</I18nextProvider>,
	);
}

test("an account that configured nothing selects the official default", () => {
	state.defaultId = "mdl_standard";
	show("en");
	expect(screen.getByRole("radio", { name: "Yonder Auto" })).toBeChecked();
});

test("a legacy provider choice remains selected", () => {
	state.defaultId = "prv_mine";
	show("en");
	expect(screen.getByRole("radio", { name: "Mine" })).toBeChecked();
});

test("picking a row saves that choice at once", async () => {
	state.defaultId = null;
	show("en");
	state.setDefault.mockImplementationOnce((_id, handlers) => handlers.onSuccess());
	await userEvent.click(screen.getByRole("radio", { name: "Yonder Auto" }));
	expect(state.setDefault).toHaveBeenCalledWith("mdl_standard", { onSuccess: expect.any(Function) });
	expect(screen.getByText("Saved").closest(".app-notice")).not.toBeNull();
	await userEvent.click(screen.getByRole("radio", { name: "Mine" }));
	expect(screen.queryByText("Saved")).toBeNull();
});

test("the list holds official models and own providers, and no vendor or model id", () => {
	state.defaultId = "mdl_standard";
	show("zh-CN");
	expect(screen.getAllByRole("radio").map((radio) => radio.getAttribute("aria-label"))).toEqual([
		"Yonder 智能调度",
		"Mine",
	]);
	expect(screen.getAllByText("平台额度")).toHaveLength(1);
	expect(screen.queryByText("官方")).toBeNull();
	expect(screen.getByText("自带")).toBeInTheDocument();
	expect(screen.getByRole("radio", { name: "Mine" })).toHaveAccessibleDescription(
		"使用自己的供应商，推理费用自付 自带",
	);
});
