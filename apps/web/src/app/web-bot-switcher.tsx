import type { Conversation, Member } from "@yonder/protocol";
import { Avatar, Button, cn, IconButton, MenuSurface } from "@yonder/ui-components";
import { useContacts, useConversations } from "@yonder/ui-data";
import { MAIN_CONVERSATION, Overlay, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { List, Plus } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CreateBot } from "../pages/chat-actions/create-bot.tsx";
import { botDirectConversation, webBotRows } from "./web-yonder-navigation.ts";

export function WebBotSwitcher({
	main,
	personId,
	conversation,
	onOpen,
}: {
	main: Member | undefined;
	personId: string | undefined;
	conversation: Conversation | undefined;
	onOpen: (id: string) => void;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const contacts = useContacts();
	const conversations = useConversations();
	const bots = webBotRows(main, contacts.data?.items, personId);
	const [open, setOpen] = useState(false);
	const [creating, setCreating] = useState(false);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const root = useRef<HTMLDivElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const panel = useRef<HTMLDivElement>(null);
	const id = useId();

	useEffect(() => {
		if (!open) return;
		panel.current?.focus();
		const dismiss = (event: Event) => {
			if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
		};
		document.addEventListener("pointerdown", dismiss);
		document.addEventListener("focusin", dismiss);
		return () => {
			document.removeEventListener("pointerdown", dismiss);
			document.removeEventListener("focusin", dismiss);
		};
	}, [open]);

	const close = () => {
		setOpen(false);
		trigger.current?.focus();
	};
	const select = async (bot: Member) => {
		setFailed(false);
		if (bot.isDefault || bot.id === main?.id) {
			close();
			onOpen(MAIN_CONVERSATION);
			return;
		}
		let chat = botDirectConversation(bot.id, conversations.data?.items);
		if (!chat) {
			setBusy(true);
			const result = await conversations.refetch();
			setBusy(false);
			if (!panel.current) return;
			chat = botDirectConversation(bot.id, result.data?.items);
		}
		if (!chat) return setFailed(true);
		close();
		onOpen(chat.id);
	};
	const closeCreate = () => {
		setCreating(false);
		requestAnimationFrame(() => trigger.current?.focus());
	};
	const label = t("bots.myBots");
	return (
		<div ref={root} data-web-bot-switcher className="pointer-events-auto relative">
			<IconButton
				ref={trigger}
				size="sm"
				aria-label={label}
				title={label}
				aria-expanded={open}
				aria-controls={open ? id : undefined}
				onClick={() => {
					setFailed(false);
					setOpen(!open);
				}}
				className="rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-bg-base)]"
			>
				<List size={ICON_SIZE.sm} aria-hidden="true" />
			</IconButton>
			{open ? (
				<MenuSurface
					id={id}
					role="region"
					aria-label={label}
					fitContent={false}
					surface="solid"
					className="w-[min(calc(var(--dialog-width-min)_-_var(--spacing-5)),calc(100vw_-_var(--rail-width)_-_var(--spacing-8)))]"
					onKeyDown={(event) => {
						if (event.key !== "Escape") return;
						event.preventDefault();
						event.stopPropagation();
						close();
					}}
				>
					<div ref={panel} tabIndex={-1} className="outline-none">
						<div className="flex items-center justify-between px-[var(--spacing-3)] py-[var(--spacing-1)]">
							<h2 className="text-body font-semibold">{label}</h2>
							<IconButton
								size="sm"
								aria-label={t("chatActions.createBot")}
								title={t("chatActions.createBot")}
								onClick={() => {
									close();
									setCreating(true);
								}}
							>
								<Plus size={ICON_SIZE.md} aria-hidden="true" />
							</IconButton>
						</div>
						<ul className="max-h-[min(45dvh,var(--dialog-width-min))] overflow-y-auto overscroll-contain">
							{bots.map((bot) => {
								const name = bot.selectedNickname || bot.displayName;
								const role = bot.botRoleLabel?.trim();
								const selected = Boolean(conversation?.members.some(({ memberId }) => memberId === bot.id));
								return (
									<li key={bot.id} className="border-b border-[var(--color-border-subtle)] last:border-b-0">
										<button
											type="button"
											aria-current={selected || undefined}
											title={role ? `${name} · ${role}` : name}
											disabled={busy}
											onClick={() => void select(bot)}
											className={cn(
												"flex w-full min-w-0 items-center gap-[var(--spacing-2)] rounded-[var(--radius-control-sm)] px-[var(--spacing-3)] py-[var(--spacing-1)] text-start text-body",
												"focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-accent)]",
												selected ? "bg-[var(--color-bg-selected)]" : "hover:bg-[var(--color-bg-hover)]",
											)}
										>
											<Avatar name={name} src={bot.avatarUrl} size={36} kind="bot" color={bot.avatarColor} />
											<span className="min-w-0 max-w-1/2 shrink-0 truncate">{name}</span>
											{role ? (
												<span className="min-w-0 flex-1 truncate border-s border-[var(--color-border-subtle)] ps-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
													{role}
												</span>
											) : null}
										</button>
									</li>
								);
							})}
						</ul>
						{contacts.isPending ? (
							<p role="status" className="p-[var(--spacing-3)] text-caption">
								{t("app.loading")}
							</p>
						) : null}
						{!contacts.isPending && !contacts.isError && !bots.length ? (
							<p className="p-[var(--spacing-3)] text-caption">{t("bots.empty")}</p>
						) : null}
						{contacts.isError ? (
							<Button variant="link" size="sm" onClick={() => void contacts.refetch()}>
								{t("app.retry")}
							</Button>
						) : null}
						{failed ? (
							<p role="alert" className="p-[var(--spacing-3)] text-caption">
								{t("nav.botChatUnavailable")}
							</p>
						) : null}
					</div>
				</MenuSurface>
			) : null}
			{creating ? (
				<Overlay open title={t("chatActions.createBot")} closeLabel={t("app.close")} mode={mode} onClose={closeCreate}>
					<CreateBot
						onCreated={(next) => {
							closeCreate();
							onOpen(next);
						}}
					/>
				</Overlay>
			) : null}
		</div>
	);
}
