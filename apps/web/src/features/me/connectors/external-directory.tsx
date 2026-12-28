import { Button, TextField } from "@yonder/ui-components";
import { type ExternalConnector, useExternalConnectors } from "@yonder/ui-data";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { copyText } from "../../../lib/clipboard.ts";
import { ProviderLink } from "../../../lib/provider-link.tsx";
import { ConnectorPanel } from "./connector-panel.tsx";
import type { ConnectorStatus } from "./connector-status.ts";
import { looksLikeMcp, parseMcp } from "./mcp-config.ts";
import { McpTools } from "./mcp-import.tsx";
import { PasteCredential } from "./paste-credential.tsx";

const help = {
	amap: "https://console.amap.com/dev/key/app",
	mcdonalds: "https://open.mcd.cn/mcp/login",
	luckin: "https://open01.luckincoffeecdn.com/mcp#quickstart",
	notion: "https://app.notion.com/developers/connections",
	hackernews: null,
};
type MacApp = "xiaohongshu" | "douyin";
type BuiltIn = keyof typeof help;
type App = BuiltIn | MacApp;
const sections = {
	amap: "developer",
	mcdonalds: "dining",
	luckin: "dining",
	xiaohongshu: "macPage",
	douyin: "macPage",
	hackernews: "news",
	notion: "developer",
} as const satisfies Record<App, string>;
type Ask = ((draft: string) => void) | undefined;

export function useExternalDirectory(show: boolean, onMac: boolean) {
	const { t } = useTranslation();
	const { query, change, unavailable } = useExternalConnectors(show);
	const enabled = show && !unavailable && !!query.data?.items.length;
	const [selected, select] = useState<App | ExternalConnector["id"] | null>(null);
	const close = () => select(null);
	const remote = enabled ? (query.data?.items ?? []) : [];
	const custom = remote
		.filter((x) => x.connected && /^mcp_[0-9a-f]{16}$/.test(x.id))
		.map((x) => ({
			id: `external:${x.id}`,
			name: x.name,
			brand: undefined,
			device: false,
			description: [
				x.host,
				x.toolCount === undefined && !x.tools
					? t("connectors.mcp.unknown")
					: t("connectors.mcp.tools", { count: x.toolCount ?? x.tools?.length ?? 0 }),
			]
				.filter(Boolean)
				.join(" · "),
			status: { kind: "ready" as const, connected: true, ready: true },
			keywords: [x.host ?? "", "MCP", ...(x.tools ?? []).map((tool) => tool.name)],
			onOpen: () => select(x.id),
		}));
	function tile(id: App, device: boolean, connected: boolean) {
		const section = sections[id];
		const status: ConnectorStatus = { kind: connected ? "ready" : "available", connected, ready: connected };
		return {
			id: device ? `custom:${id}` : `external:${id}`,
			brand: undefined,
			device,
			status,
			name: t(`connectors.external.${id}.name`),
			description: t(`connectors.external.${id}.description`),
			section,
			keywords: [id, t(`connectors.external.${section}`), t(`connectors.external.keywords.${id}`)],
			onOpen: () => select(id),
		};
	}
	const items = remote.flatMap((x) => (Object.hasOwn(help, x.id) ? [tile(x.id as BuiltIn, false, x.connected)] : []));
	if (enabled) items.push(tile("xiaohongshu", true, false), tile("douyin", true, false));
	return {
		enabled,
		items,
		custom,
		notice:
			show && !unavailable && query.isError ? (
				<Button variant="link" onClick={() => void query.refetch()}>
					{t("connectors.directory.external")} · {t("connectors.loadFailed")} · {t("app.retry")}
				</Button>
			) : show && query.isLoading ? (
				<p role="status">{t("app.loading")}</p>
			) : null,
		panel: (ask: Ask) => {
			if (!enabled || !selected) return null;
			const mac = selected === "douyin" || selected === "xiaohongshu";
			const item = remote.find((app) => app.id === selected);
			if (!mac && !item) return null;
			const service = custom.find((x) => x.id === `external:${selected}`);
			const builtin = selected as App;
			return (
				<ConnectorPanel
					key={selected}
					onClose={close}
					preview={{
						title: service?.name ?? t(`connectors.external.${builtin}.name`),
						description: service?.description ?? t(`connectors.external.${builtin}.description`),
						artwork: mac ? `custom:${selected}` : `external:${selected}`,
						content: mac ? (
							<SafariAccess onMac={onMac} id={selected} ask={ask} close={close} />
						) : item ? (
							<Account item={item} change={change} ask={ask} close={close} />
						) : null,
					}}
				/>
			);
		},
	};
}

function Steps({ children }: { children: ReactNode[] }) {
	return (
		<ol className="grid gap-[var(--spacing-3)]">
			{children.map((step, index) => (
				<li key={String(index + 1)} className="flex gap-[var(--spacing-2)]">
					<span
						aria-hidden
						className="flex h-[var(--spacing-5)] w-[var(--spacing-5)] shrink-0 items-center justify-center rounded-full bg-[var(--color-bg-subtle)] text-caption font-medium text-[var(--color-text-secondary)]"
					>
						{index + 1}
					</span>
					<div>{step}</div>
				</li>
			))}
		</ol>
	);
}

function SafariAccess({ id, ask, close, onMac }: { onMac: boolean; id: MacApp; ask: Ask; close: () => void }) {
	const { t } = useTranslation();
	const [copied, setCopied] = useState<boolean>();
	const request = t("connectors.external.request", { name: t(`connectors.external.${id}.name`), slug: id });
	const url =
		id === "douyin"
			? "https://www.douyin.com/user/self?showSubTab=video&showTab=record"
			: "https://www.xiaohongshu.com/";
	return (
		<>
			<Steps>
				{t(onMac ? "connectors.external.prepareMac" : "connectors.external.remoteMac")}
				<>
					{onMac ? <ProviderLink href={url}>{t(`connectors.external.${id}.open`)}</ProviderLink> : null}{" "}
					{t(`connectors.external.${id}.prepare`)}
				</>
				{t("connectors.external.approveMac")}
			</Steps>
			<p className="text-caption text-[var(--color-text-secondary)]">
				{t("connectors.external.afterApproval")} {t(`connectors.external.${id}.draft`)}
			</p>
			{ask ? (
				<Button
					variant="primary"
					onClick={() => {
						close();
						ask(request);
					}}
				>
					{t("connectors.external.ask")}
				</Button>
			) : (
				<Button onClick={async () => setCopied(await copyText(request, { fallback: true }))}>
					{t("connectors.external.copy")}
				</Button>
			)}
			{copied !== undefined ? (
				<p role="status">{t(copied ? "connectors.external.copied" : "connectors.external.copyFailed")}</p>
			) : null}
		</>
	);
}

// Only the selected provider's bearer token may leave the device, never the configuration itself.
export function credentialValue(id: ExternalConnector["id"], raw: string): string {
	let value = raw.trim();
	if (value.startsWith("{") || looksLikeMcp(value)) {
		if (id !== "luckin" && id !== "mcdonalds") return "";
		const config = parseMcp(value);
		if (config.kind !== "remote") return "";
		const matched = config.endpoints.filter((endpoint) => endpoint.provider === id);
		if (matched.length !== 1) return "";
		value = matched[0]?.token ?? "";
	}
	if (id !== "amap") value = value.replace(/^Bearer\s+/i, "");
	return /^[a-zA-Z0-9._~+/=-]{12,8192}$/.test(value) ? value : "";
}

function Account({
	item,
	change,
	ask,
	close,
}: {
	item: ExternalConnector;
	change: ReturnType<typeof useExternalConnectors>["change"];
	ask: Ask;
	close: () => void;
}) {
	const { t } = useTranslation();
	const inputId = useId();
	const [pending, setPending] = useState(false);
	const [error, setError] = useState("");
	const [confirm, setConfirm] = useState(false);
	const { id, connected, needsCredential } = item;
	const builtin = Object.hasOwn(help, id) ? (id as BuiltIn) : undefined;
	const url = builtin ? help[builtin] : null;
	const draft = builtin ? t(`connectors.external.${builtin}.draft`) : "";
	async function save(credential?: string) {
		if (pending) return;
		setError("");
		setPending(true);
		try {
			await change(id, connected ? "disconnect" : "connect", credential);
			setConfirm(false);
		} catch (cause) {
			const code = cause && typeof cause === "object" && "code" in cause ? cause.code : "";
			setError(
				t(
					code === "invalid_credential"
						? "connectors.external.invalid"
						: code === "verification_failed"
							? "connectors.external.verification"
							: "connectors.external.failed",
				),
			);
		} finally {
			setPending(false);
		}
	}
	return (
		<>
			{connected ? (
				confirm ? (
					<>
						<p>
							{t("connectors.external.confirm", {
								name: builtin ? t(`connectors.external.${builtin}.name`) : item.name,
							})}
						</p>
						<Button variant="danger" loading={pending} onClick={() => void save()}>
							{t("connectors.disconnect")}
						</Button>
						<Button
							disabled={pending}
							onClick={() => {
								setConfirm(false);
								setError("");
							}}
						>
							{t("app.cancel")}
						</Button>
					</>
				) : (
					<>
						<p role="status">{t("connectors.mail.status.connected")}</p>
						{!builtin && item.tools?.[0]?.description && (
							<p className="text-caption text-[var(--color-text-secondary)]">{item.tools[0].description}</p>
						)}
						<McpTools item={item} />
						{draft && <p>{draft}</p>}
						{ask && draft ? (
							<Button
								variant="primary"
								onClick={() => {
									close();
									ask(draft);
								}}
							>
								{t("connectors.sheet.try")}
							</Button>
						) : null}
						<Button variant="link" disabled={pending} onClick={() => setConfirm(true)}>
							{t("connectors.disconnect")}
						</Button>
					</>
				)
			) : (
				<form
					autoComplete="off"
					className="grid gap-[var(--spacing-4)]"
					onSubmit={(event) => {
						event.preventDefault();
						const input = event.currentTarget.elements.namedItem("credential");
						const token = input instanceof HTMLInputElement ? credentialValue(id, input.value) : undefined;
						event.currentTarget.reset();
						if (needsCredential && !token) {
							setError(t("connectors.external.invalid"));
							if (input instanceof HTMLInputElement) input.focus();
							return;
						}
						void save(token);
					}}
				>
					{needsCredential && url && id !== "hackernews" ? (
						<>
							{id === "amap" || id === "notion" ? (
								<Steps>
									<>
										<ProviderLink href={url}>{t(`connectors.external.${id}.open`)}</ProviderLink>{" "}
										{t(`connectors.external.${id}.start`)}
									</>
									{t(`connectors.external.${id}.obtain`)}
									{t(`connectors.external.${id}.back`)}
								</Steps>
							) : null}
							<TextField
								id={inputId}
								name="credential"
								action={
									id === "mcdonalds" || id === "luckin" ? (
										<ProviderLink href={url}>{t(`connectors.external.${id}.open`)}</ProviderLink>
									) : undefined
								}
								label={id === "amap" ? t("connectors.external.key") : id === "notion" ? "API token" : "MCP Token"}
								placeholder={t("connectors.external.placeholder")}
								type="password"
								autoComplete="off"
								autoCapitalize="none"
								spellCheck={false}
								required
								disabled={pending}
								trailing={<PasteCredential inputId={inputId} disabled={pending} />}
								hint={t(id === "mcdonalds" || id === "luckin" ? "connectors.mcp.scope" : "connectors.external.storage")}
							/>
						</>
					) : (
						<>
							<p>{t(id === "hackernews" ? "connectors.external.public" : "connectors.external.noKey")}</p>
							<p className="text-caption text-[var(--color-text-secondary)]">
								{t("connectors.external.afterApproval")} {draft}
							</p>
						</>
					)}
					{error ? (
						<p role="alert" className="text-caption text-[var(--color-danger)]">
							{error}
						</p>
					) : null}
					<Button type="submit" variant="primary" loading={pending}>
						{t(
							error
								? "connectors.external.retry"
								: needsCredential
									? "connectors.external.verify"
									: "connectors.connect",
						)}
					</Button>
				</form>
			)}
			{connected && error ? (
				<p role="alert" className="text-[var(--color-danger)]">
					{error}
				</p>
			) : null}
		</>
	);
}
