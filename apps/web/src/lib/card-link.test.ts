import { expect, test } from "vitest";
import { cardInviteCode, cardLink } from "./card-link.ts";
import { qrTarget } from "./qr-target.ts";

test("a card link uses a share reference on the origin, with the invite code as a query", () => {
	expect(cardLink("c_1a2b3c4d5e6f7890abcdef0123456789", "https://yonder.zethai.cn")).toBe(
		"https://yonder.zethai.cn/@c_1a2b3c4d5e6f7890abcdef0123456789",
	);
	expect(cardLink("c_1a2b3c4d5e6f7890abcdef0123456789", "https://yonder.zethai.cn", "INV_1")).toBe(
		"https://yonder.zethai.cn/@c_1a2b3c4d5e6f7890abcdef0123456789?i=INV_1",
	);
});

test("a private ID cannot become a shared link", () => {
	expect(() => cardLink("abcde1", "https://yonder.zethai.cn")).toThrow();
});

test("Yonder's own scanner opens the card a shared link points at", () => {
	const link = cardLink("c_1a2b3c4d5e6f7890abcdef0123456789", "https://yonder.zethai.cn", "INV_1");
	expect(qrTarget(link, "https://yonder.zethai.cn")).toBe("@c_1a2b3c4d5e6f7890abcdef0123456789");
});

test("only a plausible invite code is taken from the query", () => {
	expect(cardInviteCode("?i=INV_1")).toBe("INV_1");
	expect(cardInviteCode("?i=")).toBeNull();
	expect(cardInviteCode("?i=a%20b")).toBeNull();
	expect(cardInviteCode("")).toBeNull();
});
