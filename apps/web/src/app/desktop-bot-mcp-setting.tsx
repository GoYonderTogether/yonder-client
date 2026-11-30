import { ListGroup, ListRow, ListSwitch } from "@yonder/ui-components";
import { useData, usePerson } from "@yonder/ui-data";
import { Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	copyDesktopBotMcpConfig,
	desktopBotMcpStatus,
	desktopBotMcpSupported,
	startDesktopBotMcp,
	stopDesktopBotMcp,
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

	useEffect(() => {
		let cancelled = false;
		void desktopBotMcpStatus()
			.then((status) => {
				if (!cancelled) setUrl(status);
			})
			.catch(() => {
				if (!cancelled) setError(true);
			});
		return () => {
			cancelled = true;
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
				await stopDesktopBotMcp();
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
					trailing={<Copy className="icon-scaled" aria-hidden="true" />}
					disabled={busy}
					onClick={() => void copy()}
				/>
			) : null}
		</ListGroup>
	);
}
