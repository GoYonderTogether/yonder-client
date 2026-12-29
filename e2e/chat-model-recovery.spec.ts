import { expect, test } from "@playwright/test";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

for (const stop of [false, true]) {
	test(`a model wait stays with the original prompt until ${stop ? "stopped" : "recovery and final failure"}`, async ({
		page,
	}) => {
		const input = message("input-01", "整理会议记录", true);
		const run = {
			id: "attempt",
			conversationId: conversation.id,
			userMessageId: input.id,
			messageId: "out-02",
			status: "queued" as const,
			failureReason: "waiting_model",
		};
		const output = { ...message(run.messageId, null, false, true), run };
		const api = await isolateChat(page, { items: [input, output] });
		const writes: string[] = [];
		await page.route("**/v1/messages/*/stop", (route) => {
			writes.push(new URL(route.request().url()).pathname);
			Object.assign(output.run, { status: "cancelled", failureReason: null });
			return route.fulfill({ json: { ok: true } });
		});
		await page.route("**/v1/messages/*/retry", (route) => {
			writes.push(new URL(route.request().url()).pathname);
			expect(route.request().headers()["idempotency-key"]).toBe(run.id);
			return route.fulfill({
				json: {
					message: { ...output, version: 2, run: { ...run, id: "retry", status: "running", failureReason: null } },
				},
			});
		});
		await page.goto(`/messages/${conversation.id}`);
		const row = page.locator('[data-message-id="input-01"]').first();
		const end = row.getByRole("button", { name: "停止", exact: true });
		const retry = row.getByRole("button", { name: "重试", exact: true });
		await expect(row.getByText(/模型暂时不可用/)).toBeVisible();
		await expect(end).toBeVisible();
		await expect(retry).toHaveCount(0);
		await expect.poll(api.connected).toBe(true);
		if (stop) {
			await end.click();
			await expect(end).toHaveCount(0);
			expect(writes).toEqual(["/v1/messages/out-02/stop"]);
			return;
		}
		api.updateRun({ ...run, status: "running", failureReason: null });
		await expect(row.getByText(/正在重新尝试/)).toBeVisible();
		await expect(end).toBeVisible();
		api.updateRun({ ...run, status: "failed", failureReason: "model_unavailable" });
		await expect(end).toHaveCount(0);
		await expect(retry).toBeVisible();
		await retry.click();
		await expect(retry).toHaveCount(0);
		await expect(row.getByText(/正在重新尝试/)).toHaveCount(0);
		expect(writes).toEqual(["/v1/messages/input-01/retry"]);
	});
}
