// Run only when changing the built-in portrait. Its filename is the upload API's content ID.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { botSVG } from "../src/yonder-mark.js";

const browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
try {
	const page = await browser.newPage({ viewport: { width: 384, height: 384 } });
	await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${botSVG()}`);
	const png = await page.screenshot({ omitBackground: true });
	const hash = createHash("sha256").update(png).digest("hex").slice(0, 16);
	const file = new URL(`../../apps/web/src/features/shared/bot-portraits/classic.${hash}.png`, import.meta.url);
	writeFileSync(file, png);
	console.log(file.pathname);
} finally {
	await browser.close();
}
