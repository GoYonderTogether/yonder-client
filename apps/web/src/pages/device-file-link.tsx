import { type DeviceFileReference, deviceFileName } from "@yonder/chat-model";
import type { ConnectorInstance } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { useConnectors } from "@yonder/ui-data";
import { Overlay, useOptionalSidePanel, useShellChrome } from "@yonder/ui-shell";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { AccountDeviceReference } from "../features/shared/device-reference.tsx";
import { useNativeFileOpen } from "../lib/use-native-file-open.ts";
import { deviceFilePage } from "./device-file-reader.tsx";

export function DeviceFileLink({
	reference,
	label,
	renderTrigger,
}: {
	reference: DeviceFileReference;
	label?: ReactNode;
	renderTrigger?: (source: ConnectorInstance | undefined, onOpen: () => void, disabled: boolean) => ReactNode;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const openNative = useNativeFileOpen();
	const side = useOptionalSidePanel();
	const query = useConnectors({ enabled: Boolean(side) });
	const [choosing, setChoosing] = useState(false);
	const [opening, setOpening] = useState(false);
	const candidates = (query.data?.items ?? []).filter(
		(source) =>
			source.connectorId === "local-files" &&
			(reference.connectionId ? source.id === reference.connectionId : source.scope === "device"),
	);
	const source = candidates.length === 1 ? candidates[0] : undefined;
	const name = label ?? deviceFileName(reference.path);
	const title = /^~\/Yonder\/[0-9a-f]{32}\/[^/]+$/.test(reference.path)
		? deviceFileName(reference.path)
		: reference.path;
	if (!side) return <>{renderTrigger ? renderTrigger(undefined, () => {}, true) : name}</>;
	function open(selected: ConnectorInstance) {
		setChoosing(false);
		const openingNative = openNative(selected, reference.path);
		if (openingNative) {
			setOpening(true);
			void openingNative
				.then((result) => {
					if (!result.handled) side?.open(deviceFilePage(selected, reference.path));
				})
				.catch((error: unknown) => {
					if (error instanceof DOMException && error.name === "AbortError") return;
					side?.open(deviceFilePage(selected, reference.path));
				})
				.finally(() => setOpening(false));
			return;
		}
		side?.open(deviceFilePage(selected, reference.path));
	}
	function onOpen() {
		if (source) open(source);
		else setChoosing(true);
	}
	const disabled = query.isPending || opening;
	return (
		<>
			{renderTrigger ? (
				renderTrigger(source, onOpen, disabled)
			) : (
				<button
					type="button"
					className="message-content-link"
					data-device-file-link
					title={title}
					disabled={disabled}
					onClick={onOpen}
				>
					{name}
				</button>
			)}
			{choosing ? (
				<Overlay
					open
					onClose={() => setChoosing(false)}
					title={t("deviceFiles.chooseSource")}
					mode={mode}
					size="small"
					closeLabel={t("app.close")}
					mobileBackLabel={t("app.back")}
				>
					<div className="flex flex-col gap-[var(--spacing-2)] p-[var(--spacing-4)]">
						{candidates.map((option) => (
							<Button type="button" key={option.id} variant="secondary" onClick={() => open(option)}>
								<AccountDeviceReference embedded deviceId={option.deviceId} name={option.deviceName} />
							</Button>
						))}
						{!candidates.length ? (
							<p role="status">
								{t(query.isPending ? "app.loading" : query.isError ? "deviceFiles.readFailed" : "deviceFiles.noSource")}
							</p>
						) : null}
						{query.isError ? (
							<Button type="button" variant="link" onClick={() => void query.refetch()}>
								{t("app.retry")}
							</Button>
						) : null}
					</div>
				</Overlay>
			) : null}
		</>
	);
}
