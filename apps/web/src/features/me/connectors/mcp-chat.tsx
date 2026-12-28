import { Button, ConnectorArtwork } from "@yonder/ui-components";
import { type ExternalApproval, useExternalApprovals } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { looksLikeMcp, type McpConfig, parseMcp } from "./mcp-config.ts";
import { McpImport } from "./mcp-import.tsx";

export function useMcpPaste(scope: string) {
	const [local, setLocal] = useState<{ scope: string; config: McpConfig }>();
	if (local && local.scope !== scope) setLocal(undefined);
	function intercept(raw: string) {
		if (!looksLikeMcp(raw)) return false;
		// Keep only parsed connection fields in memory. In particular, do not pass the
		// clipboard to the draft store, long-paste file converter or chat send queue.
		setLocal({ scope, config: parseMcp(raw) });
		return true;
	}
	return {
		intercept,
		panel: local?.scope === scope ? <McpImport initial={local.config} onClose={() => setLocal(undefined)} /> : null,
	};
}

type Decision = Awaited<ReturnType<ReturnType<typeof useExternalApprovals>["decide"]>>;
type Receipt = Pick<Decision, "result"> & { status: Decision["status"] | "expired" };

function Details({ value }: { value: unknown }) {
	if (!value || typeof value !== "object")
		return <span className="whitespace-pre-wrap">{String(value).replace(/Bearer\s+\S+/gi, "••••")}</span>;
	if (!Object.keys(value).length) return <span>—</span>;
	return (
		<dl className="grid min-w-0 gap-[var(--spacing-2)] text-body">
			{Object.entries(value).map(([key, v]) => (
				<div key={key} className="flex min-w-0 flex-wrap justify-between gap-[var(--spacing-2)]">
					<dt className="min-w-0 text-[var(--color-text-secondary)]">{Array.isArray(value) ? Number(key) + 1 : key}</dt>
					<dd className="min-w-0 font-medium">
						{/authorization|secret|pass(word|code)|token|api[_-]?key|cookie/i.test(key) ? (
							"••••"
						) : (
							<Details value={v} />
						)}
					</dd>
				</div>
			))}
		</dl>
	);
}

export function McpApproval({ conversationId }: { conversationId: string }) {
	const { query, decide } = useExternalApprovals(conversationId);
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const [open, show] = useState<ExternalApproval>();
	const [receipt, setReceipt] = useState<Receipt>();
	const [busy, setBusy] = useState(false);
	const lock = useRef(false);
	const handled = useRef(new Set<string>());
	const pending = query.data?.items.find(
		(x) => x.conversationId === conversationId && !handled.current.has(x.id) && Date.parse(x.expiresAt) > Date.now(),
	);
	function close() {
		if (lock.current) return;
		show(undefined);
		setReceipt(undefined);
		void query.refetch();
	}
	async function respond(decision: "approve" | "reject") {
		if (!open || receipt || lock.current || handled.current.has(open.id)) return;
		handled.current.add(open.id);
		if (
			!(Date.parse(open.expiresAt) > Date.now()) ||
			!query.data?.items.some((row) => row.id === open.id && row.conversationId === conversationId)
		) {
			setReceipt({ status: "expired" });
			return;
		}
		lock.current = true;
		setBusy(true);
		try {
			const result = await decide(open.id, decision);
			setReceipt(
				result.ok === true && ["completed", "rejected", "failed", "outcome_unknown"].includes(result.status)
					? result
					: { status: "outcome_unknown" },
			);
		} catch (e) {
			const code = e && typeof e === "object" && "code" in e ? e.code : "";
			setReceipt({
				status: code === "not_found" || code === "expired" || code === "disconnected" ? "expired" : "outcome_unknown",
			});
		} finally {
			lock.current = false;
			setBusy(false);
			void query.refetch();
		}
	}
	const item = open ?? pending;
	if (!item) return null;
	return (
		<>
			<button
				type="button"
				className="flex min-w-0 items-center gap-[var(--spacing-2)] rounded-[var(--radius-card)] bg-[var(--color-bg-subtle)] p-[var(--spacing-3)] text-left"
				onClick={() => show(item)}
			>
				<ConnectorArtwork id={`external:${item.providerId}`} size={32} />
				<span className="min-w-0 flex-1 truncate text-body font-medium">
					{t("connectors.mcp.pending")} · {item.providerName}
					<span className="block truncate text-caption text-[var(--color-text-secondary)]">{item.toolName}</span>
				</span>
				<span className="shrink-0 text-[var(--color-accent-text)]">{t("connectors.mcp.details")}</span>
			</button>
			{open && (
				<Overlay
					open
					title={t(receipt ? "connectors.mcp.receipt" : "connectors.mcp.pending")}
					mode={mode}
					mobilePresentation="large-sheet"
					closeLabel={t("app.close")}
					onClose={close}
				>
					<div className="grid min-w-0 gap-[var(--spacing-4)] p-[var(--spacing-4)] [overflow-wrap:anywhere]">
						<div className="flex items-center gap-[var(--spacing-3)]">
							<ConnectorArtwork id={`external:${open.providerId}`} />
							<div className="min-w-0">
								<strong>{open.providerName}</strong>
								<p dir="ltr">{open.host}</p>
							</div>
						</div>
						<div className="min-w-0">
							<p className="text-caption text-[var(--color-text-secondary)]">{t("connectors.mcp.action")}</p>
							<strong dir="ltr">{open.toolName}</strong>
						</div>
						{receipt ? (
							<>
								<p role="status">{t(`connectors.mcp.${receipt.status}`)}</p>
								{receipt.result != null && <Details value={receipt.result} />}
								<Button variant="primary" onClick={close}>
									{t("connectors.mcp.done")}
								</Button>
							</>
						) : (
							<>
								<div>
									<p className="text-caption text-[var(--color-text-secondary)]">{t("connectors.mcp.impact")}</p>
									<p>{open.description}</p>
								</div>
								<div className="min-w-0">
									<p className="text-caption text-[var(--color-text-secondary)]">{t("connectors.mcp.args")}</p>
									<div className="mt-[var(--spacing-1)] min-w-0 rounded-[var(--radius-control)] bg-[var(--color-bg-subtle)] p-[var(--spacing-3)]">
										<Details value={open.arguments} />
									</div>
								</div>
								<p className="text-caption text-[var(--color-text-secondary)]">
									{t("connectors.mcp.warning")}{" "}
									{t("connectors.mcp.expiry", { time: new Date(open.expiresAt).toLocaleTimeString() })}
								</p>
								<div className="grid grid-cols-2 gap-[var(--spacing-3)]">
									<Button disabled={busy} onClick={() => void respond("reject")}>
										{t("connectors.mcp.reject")}
									</Button>
									<Button variant="primary" disabled={busy} onClick={() => void respond("approve")}>
										{t("connectors.mcp.approve")}
									</Button>
								</div>
							</>
						)}
					</div>
				</Overlay>
			)}
		</>
	);
}
