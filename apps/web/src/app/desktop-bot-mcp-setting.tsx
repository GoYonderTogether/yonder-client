import { ListGroup, ListRow, ListSwitch } from "@yonder/ui-components";
import { useData, usePerson } from "@yonder/ui-data";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	BOT_MCP_CHANGED,
	copyDesktopBotMcpConfig,
	desktopBotMcpStatus,
	desktopBotMcpSupported,
	forgetDesktopBotMcp,
	startDesktopBotMcp,
} from "../lib/desktop-bot-mcp.ts";

export function DesktopBotMcpSetting() {
	return desktopBotMcpSupported() ? <LocalBotMcpControl /> : null;
}

function LocalBotMcpControl() {
	const { t } = useTranslation();
	const { api, client } = useData();
	const personId = usePerson()?.id;
	const [url, setUrl] = useState<string | null>();
	const [busy, setBusy] = useState(false);
	const [copied, setCopied] = useState(false);
	const [error, setError] = useState(false);

	// The frame resumes local MCP at start-up; this page only shows what is running. It re-reads on
	// focus and on an event the frame's resume sends, so the row shows the listener as soon as it
	// exists rather than staying off until the person leaves and comes back.
	useEffect(() => {
		let cancelled = false;
		const read = () =>
			void desktopBotMcpStatus()
				.then((current) => {
					if (!cancelled) setUrl(current);
				})
				.catch(() => {
					if (!cancelled) setError(true);
				});
		read();
		window.addEventListener("focus", read);
		window.addEventListener(BOT_MCP_CHANGED, read);
		return () => {
			cancelled = true;
			window.removeEventListener("focus", read);
			window.removeEventListener(BOT_MCP_CHANGED, read);
		};
	}, []);

	async function toggle(enabled: boolean) {
		if (!personId || busy || !!url === enabled) return;
		setBusy(true);
		setCopied(false);
		setError(false);
		try {
			if (enabled) setUrl(await startDesktopBotMcp(api, client, personId));
			else {
				await forgetDesktopBotMcp();
				setUrl(null);
			}
		} catch {
			setError(true);
		} finally {
			setBusy(false);
		}
	}

	async function copy() {
		setError(false);
		try {
			await copyDesktopBotMcpConfig();
			setCopied(true);
		} catch {
			setCopied(false);
			setError(true);
		}
	}

	return (
		<ListGroup>
			<ListSwitch
				title={t("me.general.botMcp.title")}
				subtitle={t("me.general.botMcp.description")}
				checked={!!url}
				disabled={url === undefined || !personId}
				busy={busy}
				error={error ? t("me.general.botMcp.error") : undefined}
				onChange={(enabled) => void toggle(enabled)}
			/>
			{url ? (
				<ListRow
					title={t(copied ? "me.general.botMcp.copied" : "me.general.botMcp.copy")}
					subtitle={url}
					trailing={<Copy size={ICON_SIZE.sm} aria-hidden="true" />}
					disabled={busy}
					onClick={() => void copy()}
				/>
			) : null}
		</ListGroup>
	);
}
