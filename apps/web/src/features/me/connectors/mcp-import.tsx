import { Button, ConnectorArtwork, TextField } from "@yonder/ui-components";
import { type ExternalConnector, useExternalConnectors } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type McpConfig, parseMcp } from "./mcp-config.ts";
import { PasteCredential } from "./paste-credential.tsx";

export function McpTools({ item }: { item: ExternalConnector }) {
	const { t } = useTranslation();
	const count = item.toolCount ?? item.tools?.length;
	if (count === undefined) return null;
	const title = t("connectors.mcp.tools", { count });
	if (!item.tools?.length) return <p>{title}</p>;
	return (
		<details className="min-w-0">
			<summary className="cursor-pointer text-body font-medium text-[var(--color-accent-text)]">{title}</summary>
			<ul className="mt-[var(--spacing-2)] grid gap-[var(--spacing-3)] [overflow-wrap:anywhere]">
				{item.tools.map((tool) => (
					<li key={tool.name}>
						<p className="font-medium">
							{tool.name}{" "}
							<span className="text-caption text-[var(--color-text-secondary)]">
								{t(tool.requiresConfirmation ? "connectors.mcp.confirmEach" : "connectors.mcp.read")}
							</span>
						</p>
						{tool.description && <p className="text-caption text-[var(--color-text-secondary)]">{tool.description}</p>}
					</li>
				))}
			</ul>
		</details>
	);
}

export function McpImport({
	initial,
	onClose,
	onAsk,
}: {
	initial?: McpConfig;
	onClose: () => void;
	onAsk?: ((draft: string) => void) | undefined;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const id = useId();
	const [config, setConfig] = useState(initial);
	const [selection, select] = useState(0);
	const [item, setItem] = useState<ExternalConnector>();
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const lock = useRef(false);
	const endpoints = config?.kind === "remote" ? config.endpoints : [];
	const chosen = endpoints[selection];
	const { query, importConfig, unavailable } = useExternalConnectors(Boolean(chosen));
	const known = chosen?.provider;
	const name = known ? t(`connectors.external.${known}.name`) : chosen?.name;
	const exists =
		chosen && query.data?.items.some((row) => row.connected && (known ? row.id === known : row.host === chosen.host));
	function replace(raw?: string) {
		if (lock.current) return;
		setConfig(raw ? parseMcp(raw) : undefined);
		select(0);
		setError("");
	}
	async function connect() {
		if (!chosen || lock.current || query.isError || !query.data || query.isFetching) return;
		lock.current = true;
		setBusy(true);
		setError("");
		try {
			const { url, token, name } = chosen;
			const saved = await importConfig({ url, ...(known ? {} : { name }), ...(token ? { token } : {}) });
			setConfig(undefined);
			setItem(saved);
		} catch (cause) {
			const code = cause && typeof cause === "object" && "code" in cause ? cause.code : "";
			setError(
				t(
					code === "invalid_endpoint"
						? "connectors.mcp.invalidHost"
						: code === "limit_reached"
							? "connectors.mcp.limit"
							: "connectors.mcp.retry",
				),
			);
		} finally {
			lock.current = false;
			setBusy(false);
		}
	}
	return (
		<Overlay
			open
			title={t(
				unavailable
					? "connectors.mcp.add"
					: item
						? "connectors.mcp.connected"
						: chosen
							? "connectors.mcp.review"
							: "connectors.mcp.add",
			)}
			mode={mode}
			mobilePresentation="large-sheet"
			closeLabel={t("app.close")}
			onClose={() => {
				if (!lock.current) onClose();
			}}
		>
			<div className="grid min-w-0 gap-[var(--spacing-4)] p-[var(--spacing-4)] [overflow-wrap:anywhere]">
				{unavailable ? (
					<p role="alert">{t("connectors.mcp.unavailable")}</p>
				) : item ? (
					<>
						<div className="flex items-center gap-[var(--spacing-3)]">
							<ConnectorArtwork id={`external:${item.id}`} />
							<strong>{item.name}</strong>
						</div>
						<McpTools item={item} />
						<Button variant="primary" onClick={onClose}>
							{t("connectors.mcp.done")}
						</Button>
					</>
				) : chosen ? (
					<>
						{endpoints.length > 1 && (
							<label className="grid gap-[var(--spacing-2)]">
								{t("connectors.mcp.pick")}
								<select
									className="min-w-0 rounded-[var(--radius-control)] bg-[var(--color-bg-subtle)] p-[var(--spacing-3)]"
									value={selection}
									disabled={busy}
									onChange={(e) => {
										select(Number(e.target.value));
										setError("");
									}}
								>
									{endpoints.map((entry, i) => (
										<option key={entry.host + entry.name} value={i}>
											{entry.host} · {entry.provider ? t(`connectors.external.${entry.provider}.name`) : entry.name}
										</option>
									))}
								</select>
							</label>
						)}
						<div className="flex items-center gap-[var(--spacing-3)]">
							<ConnectorArtwork id={known ? `external:${known}` : "mcp"} />
							<div className="min-w-0">
								<strong>{name}</strong>
								<p dir="ltr" className="text-body">
									{chosen.host}
								</p>
							</div>
						</div>
						<p>{t(chosen.token ? "connectors.mcp.credential" : "connectors.mcp.noCredential")}</p>
						<p className="text-caption text-[var(--color-text-secondary)]">
							{t("connectors.mcp.trust")} {t("connectors.mcp.privacy")}
						</p>
						{exists && <p role="status">{t("connectors.mcp.overwrite")}</p>}
						{error && (
							<p role="alert" className="text-[var(--color-danger)]">
								{error}
							</p>
						)}
						{query.isError ? (
							<Button onClick={() => void query.refetch()}>{t("app.retry")}</Button>
						) : (
							<Button
								variant="primary"
								loading={busy}
								disabled={!query.data || query.isFetching}
								onClick={() => void connect()}
							>
								{t(exists ? "connectors.mcp.replace" : "connectors.external.verify")}
							</Button>
						)}
						<Button variant="link" disabled={busy} onClick={() => replace()}>
							{t("connectors.mcp.again")}
						</Button>
					</>
				) : (
					<>
						{config ? (
							<p role="alert">{t(config.kind === "device" ? "connectors.mcp.device" : "connectors.mcp.invalid")}</p>
						) : (
							<p>{t("connectors.mcp.hint")}</p>
						)}
						{config?.kind === "device" && onAsk && (
							<Button
								onClick={() => {
									onClose();
									onAsk(t("connectors.directory.customDraft"));
								}}
							>
								{t("connectors.mcp.deviceAsk")}
							</Button>
						)}
						<TextField
							id={id}
							autoComplete="off"
							type="password"
							spellCheck={false}
							autoCapitalize="none"
							label={t("connectors.mcp.field")}
							placeholder={t("connectors.external.placeholder")}
							hint={t("connectors.mcp.privacy")}
							onPaste={(e) => {
								const value = e.clipboardData.getData("text/plain");
								if (value) {
									e.preventDefault();
									replace(value);
								}
							}}
							onChange={(e) => {
								const raw = e.target.value;
								e.target.value = "";
								if (raw) replace(raw);
							}}
							trailing={<PasteCredential inputId={id} onPasteValue={replace} />}
						/>
					</>
				)}
			</div>
		</Overlay>
	);
}
