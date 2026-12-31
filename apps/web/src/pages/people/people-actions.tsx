import { PageFrame, PageLayers, ShellProvider, useDismiss, useShellChrome } from "@yonder/ui-shell";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PEOPLE_CONTACTS_PATH, peopleChatPath } from "../../app/conversation-path.ts";
import { peopleActionPath } from "../../app/people-action.ts";
import type { usePageNavigation } from "../../app/use-page-navigation.ts";
import { InviteSection } from "../../features/me/index.ts";
import { AddContacts } from "../chat-actions/add-contacts.tsx";
import { CreateGroup } from "../chat-actions/create-group.tsx";
import { QrScanner } from "../qr-scanner.tsx";

/** Keep the parent form mounted while a phone slides to its child or a desktop replaces its detail pane. */
export function PeopleActions({ navigation }: { navigation: ReturnType<typeof usePageNavigation> }) {
	const { t } = useTranslation();
	const chrome = useShellChrome();
	const { detail } = chrome;
	const [scan, setScan] = useState({ value: "", id: 0 });
	// In wide mode the shell renders its detail inline, without a dismiss handler.
	useDismiss(chrome.mode === "wide" && Boolean(detail?.active), () => detail?.onBack());
	if (!detail) return null;
	const { path, onBack } = detail;
	const contacts = path.startsWith(`${PEOPLE_CONTACTS_PATH}/`);
	const group = peopleActionPath(contacts, "createGroup");
	const creating = path === group || path.startsWith(`${group}/`);
	const add = creating ? `${group}/add` : peopleActionPath(contacts, "addContact");
	const openChat = (id: string) => navigation.replace(peopleChatPath(id));
	const pages = [];
	if (creating) {
		pages.push({
			key: group,
			base: true,
			content: (
				<CreateGroup mobile={chrome.mode === "mobile"} onCreated={openChat} onAddContact={() => navigation.open(add)} />
			),
		});
	}
	if (path !== group) {
		pages.push({
			key: add,
			base: !creating,
			content: (
				<PageFrame title={t("chatActions.addContact")}>
					<AddContacts
						page
						key={scan.id}
						initialQuery={scan.value}
						onOpen={openChat}
						onInvite={() => navigation.open(`${add}/invite`)}
						onScan={() => navigation.open(`${add}/scan`)}
					/>
				</PageFrame>
			),
		});
	}
	if (path === `${add}/invite`) {
		pages.push({
			key: path,
			content: (
				<PageFrame title={t("friendQr.inviteTitle")}>
					<InviteSection people />
				</PageFrame>
			),
		});
	}
	if (path === `${add}/scan`) {
		pages.push({
			key: path,
			content: (
				<PageFrame title={t("chatActions.scan")}>
					<QrScanner
						onResult={(value) => {
							if (value.startsWith("/i/")) return navigation.replace(value);
							setScan((prior) => ({ value, id: prior.id + 1 }));
							onBack();
						}}
					/>
				</PageFrame>
			),
		});
	}
	return (
		<PageLayers
			pages={pages.map((page) => ({
				...page,
				content: (
					<ShellProvider value={page.key === path ? chrome : { ...chrome, headerStatusHost: undefined }}>
						{page.content}
					</ShellProvider>
				),
			}))}
			transition={chrome.mode === "mobile" && !chrome.desktop ? "hierarchy" : "instant"}
			active={detail.active}
			onBack={onBack}
		/>
	);
}
