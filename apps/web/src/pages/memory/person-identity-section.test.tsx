// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PersonIdentity } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { describe, expect, test, vi } from "vitest";
import { PersonIdentitySection } from "./person-identity-section.tsx";

const DAO = "ent_01JH7B8A9C2D3E4F5G6H7J8K9M";
const mocks = vi.hoisted(() => ({
	useEntityIdentity: vi.fn(),
	mutate: vi.fn(),
}));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useEntityIdentity: (id: string, reveal?: string) => mocks.useEntityIdentity(id, reveal),
	useUpdateEntityLink: () => ({ mutate: mocks.mutate, isPending: false, error: null }),
}));

function makeIdentity(state: "suggested" | "confirmed" | "rejected" = "suggested", masked = true): PersonIdentity {
	return {
		id: DAO,
		name: "刀哥",
		relation: "合作伙伴",
		matchedAlias: null,
		aliases: ["吴冰琪"],
		contacts: [{ kind: "phone", label: "工作", value: masked ? "••••5678" : "13800135678", masked }],
		sources: [
			{
				subjectKind: "occurrence",
				subjectId: "occ_1",
				state,
				version: state === "suggested" ? 0 : 1,
				name: "吴冰琪",
				namespace: "custom:feishu",
				sourceLabel: "飞书",
				shared: false,
				role: "sender",
				originKind: "event",
				originId: "ev_1",
				locator: null,
				occurredAt: "2027-01-02T03:00:00Z",
			},
		],
	};
}

describe("PersonIdentitySection", () => {
	test("reveals masked contact on explicit click and confirms a suggested source link", async () => {
		mocks.useEntityIdentity.mockImplementation((_id: string, reveal?: string) => ({
			data: makeIdentity("suggested", reveal !== "phone"),
		}));
		const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		render(
			<QueryClientProvider client={client}>
				<I18nextProvider i18n={createI18n("zh-CN")}>
					<MemoryRouter>
						<PersonIdentitySection entityId={DAO} />
					</MemoryRouter>
				</I18nextProvider>
			</QueryClientProvider>,
		);

		expect((await screen.findAllByText("吴冰琪")).length).toBeGreaterThanOrEqual(1);
		expect(screen.getByText("••••5678")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "查看" }));
		await waitFor(() => expect(mocks.useEntityIdentity).toHaveBeenCalledWith(DAO, "phone"));
		expect(await screen.findByText("13800135678")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "确认是TA" }));
		await waitFor(() =>
			expect(mocks.mutate).toHaveBeenCalledWith({
				subjectKind: "occurrence",
				subjectId: "occ_1",
				state: "confirmed",
				expectedVersion: 0,
			}),
		);
	});
});
