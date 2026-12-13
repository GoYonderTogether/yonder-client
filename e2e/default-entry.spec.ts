import { expect, test } from "@playwright/test";
import { bodies, conversation, isolateChat } from "./chat-fixture.ts";

test("direct signed-in routes still open the main Bot and specific conversations", async ({ page }) => {
	await isolateChat(page);
	await page.goto("/ai");
	await expect(page).toHaveURL(/\/ai$/);
	await expect(page.getByText(bodies.question, { exact: true })).toBeVisible();
	// A direct conversation route keeps its own query and hash.
	const direct = `/ai/${conversation.id}?source=fixture#latest`;
	await page.goto(direct);
	await page.reload();
	await expect(page).toHaveURL((url) => url.pathname + url.search + url.hash === direct);
	await expect(page.getByText(bodies.question, { exact: true })).toBeVisible();
});

test("direct sign-in still works for guests", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "zh-CN"));
	await page.route("**/v1/auth/refresh", (route) =>
		route.fulfill({ status: 401, json: { error: { code: "unauthorized" } } }),
	);
	await page.goto("/sign-in");
	await expect(page.locator("#sign-in-phone")).toBeVisible();
	await expect(page).toHaveURL((url) => url.pathname === "/sign-in" && !url.searchParams.has("next"));
	await page.reload();
	await expect(page).toHaveURL((url) => url.pathname === "/sign-in" && !url.searchParams.has("next"));
});
