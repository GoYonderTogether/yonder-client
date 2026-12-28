import { Button, Field, TextField } from "@yonder/ui-components";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type ChatGptProviderAdapter, chatGptError } from "./chatgpt-provider-settings.ts";

export function ChatGptProxy({
	proxy,
	subscribe,
	disabled,
	onDirtyChange,
	onSaved,
}: {
	proxy: NonNullable<ChatGptProviderAdapter["proxy"]>;
	subscribe: ChatGptProviderAdapter["subscribe"];
	disabled: boolean;
	onDirtyChange: (dirty: boolean) => void;
	onSaved: () => void;
}) {
	const { t } = useTranslation();
	const id = useId();
	const [saved, setSaved] = useState<string | null>();
	const [draft, setDraft] = useState("");
	const [open, setOpen] = useState(false);
	const [working, setWorking] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const active = useRef(true);
	useEffect(() => {
		active.current = true;
		return () => {
			active.current = false;
		};
	}, []);
	useEffect(() => {
		if (disabled) setNotice(null);
	}, [disabled]);
	const receive = useEffectEvent((value: string | null) => {
		if (!open || draft.trim() === (saved ?? "")) setDraft(value ?? "");
		setSaved(value);
		setError(null);
		setNotice(null);
	});
	useEffect(
		() =>
			subscribe((value) => {
				if (value !== undefined) receive(value);
			}),
		[subscribe],
	);
	const read = useEffectEvent(() => proxy.read());
	useEffect(() => {
		if (saved !== undefined || error) return;
		let reading = true;
		read().then(
			(value) => {
				if (reading) setSaved(value);
			},
			() => {
				if (reading) setError("storage_error");
			},
		);
		return () => {
			reading = false;
		};
	}, [saved, error]);

	const dirty = open && draft.trim() !== (saved ?? "");
	useLayoutEffect(() => onDirtyChange(dirty || working), [dirty, working, onDirtyChange]);
	const busy = disabled || working;
	async function apply(value: string | null) {
		if (busy) return;
		setWorking(true);
		setError(null);
		setNotice(null);
		try {
			if (value) await proxy.test(value);
			if (!active.current) return;
			if (value !== saved) {
				await proxy.save(value);
				if (!active.current) return;
				setSaved(value);
				onSaved();
			}
			setOpen(false);
			setNotice(value === null ? "networkRestored" : value === saved ? "connected" : "proxySaved");
		} catch (cause) {
			setError(chatGptError(cause) ?? "network_error");
		} finally {
			setWorking(false);
		}
	}
	const Chevron = open ? ChevronUp : ChevronDown;
	return (
		<>
			<Field inline label={t("models.chatGpt.proxy")} htmlFor={id}>
				<button
					id={id}
					type="button"
					className="flex min-w-0 items-center justify-between gap-[var(--spacing-2)] px-[var(--spacing-1)] text-body text-start"
					disabled={busy || dirty || (saved === undefined && !error)}
					aria-expanded={open}
					onClick={() => {
						setError(null);
						setNotice(null);
						if (saved !== undefined) {
							setDraft(saved ?? "");
							setOpen(!open);
						}
					}}
				>
					<span className="truncate">
						{saved === undefined
							? t(error ? "app.retry" : "app.loading")
							: (saved ?? t("models.chatGpt.defaultNetwork"))}
					</span>
					<Chevron size={16} aria-hidden="true" className="shrink-0 text-[var(--color-text-secondary)]" />
				</button>
			</Field>
			{open ? (
				<TextField
					inline
					label={t("models.chatGpt.proxyAddress")}
					placeholder="http://127.0.0.1:7890"
					value={draft}
					disabled={busy}
					autoComplete="off"
					spellCheck={false}
					onChange={(event) => {
						setDraft(event.target.value);
						setError(null);
					}}
					onKeyDown={(event) => {
						if (event.key === "Enter") {
							event.preventDefault();
							if (draft.trim()) void apply(draft.trim());
						}
					}}
				/>
			) : null}
			{open || error || notice ? (
				<div className="flex flex-col gap-[var(--spacing-2)] py-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
					{open ? <span>{t("models.chatGpt.proxyHint")}</span> : null}
					{error ? (
						<span role="alert" className="text-[var(--color-danger)]">
							{t(`models.chatGpt.error.${error}`)}
						</span>
					) : null}
					{notice ? (
						<span role="status" className="text-[var(--color-success)]">
							{t(`models.chatGpt.${notice}`)}
						</span>
					) : null}
					{open ? (
						<div className="flex flex-wrap items-center justify-end gap-[var(--spacing-2)]">
							{saved ? (
								<Button size="sm" variant="link" className="me-auto" disabled={busy} onClick={() => void apply(null)}>
									{t("models.chatGpt.restoreNetwork")}
								</Button>
							) : null}
							<Button
								size="sm"
								variant="secondary"
								disabled={busy}
								onClick={() => {
									setOpen(false);
									setError(null);
								}}
							>
								{t("app.cancel")}
							</Button>
							<Button
								size="sm"
								variant="primary"
								disabled={!draft.trim() || busy}
								loading={working}
								onClick={() => void apply(draft.trim())}
							>
								{t(!saved || dirty ? "models.chatGpt.testSave" : "models.chatGpt.testConnection")}
							</Button>
						</div>
					) : null}
				</div>
			) : null}
		</>
	);
}
