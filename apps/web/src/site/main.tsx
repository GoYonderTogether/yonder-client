/**
 * Entry of the public site (`VITE_YONDER_SURFACE=site`): the landing, the download page, the two legal
 * documents, invitations, public text links and the signed-in points checkout. Any other address
 * goes back to the landing without loading the application.
 */
import { resolveDownload } from "../features/landing/downloads.ts";
import { BUILD_VERSION } from "../lib/config.ts";

const root = document.getElementById("root");
if (!root) throw new Error("site.html has no #root element");

const path = location.pathname.replace(/\/+$/, "") || "/";
const invitation = /^\/i\/([A-Za-z0-9_-]{1,64})$/.exec(path)?.[1];

if (path === "/s" || path.startsWith("/s/")) {
	const code = /^\/s\/([a-f0-9]{32})$/.exec(path)?.[1];
	void import("./mount-share.tsx").then(({ mountShare }) => mountShare(root, code));
} else if (invitation) {
	void import("./mount-invite.tsx").then(({ mountInvite }) =>
		mountInvite(root, { mode: "invite", inviteCode: invitation }),
	);
} else if (path === "/login" || path === "/me/quota") {
	void import("./mount-invite.tsx").then(({ mountInvite }) =>
		mountInvite(root, { mode: path === "/me/quota" ? "quota" : "login" }),
	);
} else if (path === "/download") {
	void import("./mount-invite.tsx").then(({ mountInvite }) => mountInvite(root, { mode: "download" }));
} else if (path === "/") {
	const { href } = resolveDownload(BUILD_VERSION, __YONDER_IOS_DOWNLOAD__);
	for (const link of root.querySelectorAll<HTMLAnchorElement>("[data-intro-download]")) link.href = href;
	void import("../app/mount-landing.tsx").then(({ mountLanding }) =>
		mountLanding(root, false, { publicInvitation: true }),
	);
} else if (path === "/terms" || path === "/privacy") {
	void import("./mount-legal.tsx").then(({ mountLegal }) => mountLegal(root, path === "/terms" ? "terms" : "privacy"));
} else {
	location.replace("/");
}
