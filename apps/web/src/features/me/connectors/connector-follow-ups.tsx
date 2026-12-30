import { BRANDS, type ConnectorFollowUp, type ConnectorInstance } from "@yonder/protocol";
import { Button, ListGroup } from "@yonder/ui-components";
import { useConnectorFollowUps, useConnectors } from "@yonder/ui-data";
import { Send } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

const names: Record<string, string> = {
	deepseek: "DeepSeek",
	kimi: "Kimi",
	telegram: "Telegram",
	chatgpt: "ChatGPT",
	claude: "Claude",
	codex: "Codex",
};

function sourceName(source: string, locale: string) {
	const brand = BRANDS.find((entry) => entry.id === source);
	return (
		brand?.name[locale.startsWith("zh") ? "zh" : "en"] ??
		(Object.hasOwn(names, source) ? (names[source] ?? source) : source)
	);
}

function actionKey(item: ConnectorFollowUp) {
	return item.kind === "continuation" ? item.requestId : item.clientNonce;
}

export function ConnectorFollowUps({ instances }: { instances?: readonly ConnectorInstance[] | undefined }) {
	const { query, act } = useConnectorFollowUps();
	const { t, i18n } = useTranslation();
	const navigate = useNavigate();
	const [pending, setPending] = useState<string>();
	const [failed, setFailed] = useState<string>();
	const active = useRef<AbortController | null>(null);
	useEffect(() => () => active.current?.abort(), []);
	const items = query.isSuccess && !query.isPlaceholderData ? query.data.items : [];
	const current = useConnectors({ enabled: !instances && items.some((item) => item.kind !== "request") });
	const grants =
		instances ??
		(current.isSuccess && !current.isPlaceholderData && !current.data.snapshotUnavailable ? current.data.items : []);
	const rows = items.flatMap((item) => {
		const grant =
			item.kind === "request"
				? undefined
				: grants.find(
						(g) =>
							g.id === item.connectionId &&
							g.revision === item.revision &&
							g.deviceId === item.deviceId &&
							g.connectorId === item.connectorId,
					);
		if (!grant && item.kind !== "request") return [];
		return [{ item, grant }];
	});
	if (!rows.length) return null;

	async function run(item: ConnectorFollowUp, body: string) {
		if (active.current || query.isFetching || query.isPaused) return;
		const request = new AbortController();
		active.current = request;
		setPending(actionKey(item));
		setFailed(undefined);
		try {
			const sent = await act(item, body, request.signal);
			if (sent && !request.signal.aborted)
				void navigate(`/messages/${encodeURIComponent(item.conversationId)}`, {
					state: { statusMessageId: item.messageId },
				});
		} catch {
			if (!request.signal.aborted) setFailed(actionKey(item));
		} finally {
			active.current = null;
			if (!request.signal.aborted) setPending(undefined);
		}
	}

	return (
		<ListGroup title={t("connectors.followUps.title")}>
			{rows.map(({ item, grant }) => (
				<FollowUp
					key={actionKey(item)}
					item={item}
					device={grant?.deviceName}
					name={item.kind === "continuation" ? (grant?.name ?? "") : sourceName(item.source, i18n.language)}
					pending={pending === actionKey(item)}
					busy={!!pending || query.isFetching || query.isPaused}
					failed={failed === actionKey(item)}
					run={run}
				/>
			))}
		</ListGroup>
	);
}

function FollowUp({
	item,
	name,
	device,
	busy,
	pending,
	failed,
	run,
}: {
	item: ConnectorFollowUp;
	name: string;
	device: string | undefined;
	busy: boolean;
	pending: boolean;
	failed: boolean;
	run: (item: ConnectorFollowUp, body: string) => void;
}) {
	const { t } = useTranslation();
	const hint = useId();
	const reply = item.kind !== "continuation";
	const waiting = !reply && item.continuation === "pending";
	const body = reply
		? t(item.kind === "request" ? "connectors.followUps.request" : "connectors.followUps.review", { source: name })
		: t("connectors.customContinuation.retry");
	const title = reply
		? t(item.kind === "request" ? "connectors.followUps.requestTitle" : "connectors.followUps.reviewTitle", {
				source: name,
			})
		: name;
	return (
		<li data-follow-up={item.kind} className="px-[var(--spacing-4)] py-[var(--spacing-3)] wrap-anywhere">
			<p className="text-body font-medium">{[title, device].filter(Boolean).join(" · ")}</p>
			<p id={hint} className="text-caption text-[var(--color-text-secondary)]">
				{reply
					? t("connectors.followUps.privateReply")
					: t(waiting ? "connectors.customContinuation.pending" : "connectors.customContinuation.failed")}
			</p>
			{!waiting && (
				<Button
					variant="link"
					className="h-auto min-h-[var(--hit-target)] max-w-full text-start"
					disabled={busy}
					loading={pending}
					aria-describedby={hint}
					onClick={() => void run(item, body)}
				>
					{reply && <Send aria-hidden />}
					<span className="whitespace-normal wrap-anywhere">{body}</span>
				</Button>
			)}
			{failed && (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{t(reply ? "connectors.followUps.notSent" : "connectors.requestContinueFailed")}
				</p>
			)}
		</li>
	);
}
