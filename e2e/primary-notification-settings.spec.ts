import { expect, test } from "@playwright/test";
import { conversation, isolateChat } from "./chat-fixture.ts";

for (const phone of [true, false]) {
	test.describe(phone ? "phone" : "desktop", () => {
		test.use({
			viewport: { width: phone ? 390 : 1366, height: 844 },
			isMobile: phone,
			hasTouch: phone,
			...(phone && {
				userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
			}),
			reducedMotion: "reduce",
		});
		test("notification settings do not expose a retired primary Bot mute or change saved preferences", async ({
			page,
		}, info) => {
			await isolateChat(page);
			let muted = true;
			await page.route("**/v1/conversations", (r) => r.fulfill({ json: { items: [{ ...conversation, muted }] } }));
			await page.route(`**/v1/conversations/${conversation.id}/preferences`, (r) => {
				muted = r.request().postDataJSON().muted;
				return r.fulfill({ json: { ok: true } });
			});
			await page.goto("/me/notifications");
			await expect(page.getByRole("heading", { name: "消息通知" }).first()).toBeVisible();
			const toggle = page.getByRole("switch", { name: "消息免打扰" });
			await expect(toggle).toHaveCount(0);
			await page.screenshot({ path: info.outputPath("settings.png"), animations: "disabled" });
			expect(muted).toBe(true);
		});
	});
}
