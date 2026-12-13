import type { Provider } from "@yonder/protocol";
import { Button, IconButton } from "@yonder/ui-components";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { MoreHorizontal, Pencil } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ProviderActivity } from "./provider-activity.tsx";

export function ProviderRow({
	provider,
	notice,
	onEdit,
	onDuplicate,
	onTest,
	onDelete,
}: {
	provider: Provider;
	notice: boolean | null;
	onEdit?: (() => void) | undefined;
	onDuplicate?: (() => void) | undefined;
	onTest: () => void;
	onDelete: () => void;
}) {
	const { t } = useTranslation();
	const { mode, desktop } = useShellChrome();
	const [actionsOpen, setActionsOpen] = useState(false);
	if (provider.scope !== "user") return null;
	const configured = provider.keyConfigured || (provider.origin === "device" && !!provider.endpointId);
	const description = [
		(provider.transports?.length ? provider.transports : [provider.origin])
			.map((v) => t(v === "cloud" ? "models.cloudNet" : "models.deviceNet"))
			.join(" → "),

		provider.origin === "device"
			? t(provider.deviceStatus === "online" ? "models.deviceOnline" : "models.deviceOffline")
			: null,
		provider.origin === "device" ? provider.deviceName : null,
		!configured ? t("models.notConfigured") : !provider.enabled ? t("models.disabled") : null,
	]
		.filter(Boolean)
		.join(" · ");
	const closeActions = () => setActionsOpen(false);
	function runAction(action: () => void) {
		closeActions();
		action();
	}
	return (
		<li className="border-b border-dashed border-[var(--color-border)] last:border-b-0">
			<div className="flex min-h-[var(--row-height)] items-center gap-[var(--spacing-1)] px-[var(--spacing-3)] py-[var(--spacing-2)]">
				<div className="min-w-0 flex-1">
					<p className="truncate text-body" title={provider.defaultModel ?? undefined}>
						{provider.name}{" "}
						{provider.defaultModel ? (
							<span className="text-caption text-[var(--color-text-secondary)]">· {provider.defaultModel}</span>
						) : null}
						{provider.note ? (
							<span className="text-caption text-[var(--color-text-tertiary)]"> · {provider.note}</span>
						) : null}
					</p>
					{description ? (
						<p className="truncate text-caption text-[var(--color-text-tertiary)]">{description}</p>
					) : null}
					<ProviderActivity provider={provider} />
					{notice !== null ? (
						<p
							role="status"
							className={
								notice ? "text-caption text-[var(--color-success)]" : "text-caption text-[var(--color-danger)]"
							}
						>
							{t(notice ? "models.testPassed" : "models.testFailed")}
						</p>
					) : null}
				</div>
				<span className="shrink-0 text-caption text-[var(--color-text-tertiary)]">
					{t("models.modelCount", { count: provider.models.length })}
				</span>
				<div className="flex shrink-0 items-center">
					{onEdit ? (
						<IconButton size="sm" aria-label={t("models.editAction")} title={t("models.editAction")} onClick={onEdit}>
							<Pencil size={16} aria-hidden="true" />
						</IconButton>
					) : null}
					<IconButton
						size="sm"
						aria-label={t("models.moreActions")}
						title={t("models.moreActions")}
						aria-haspopup="dialog"
						aria-expanded={actionsOpen}
						onClick={() => setActionsOpen(true)}
					>
						<MoreHorizontal size={16} aria-hidden="true" />
					</IconButton>
				</div>
			</div>
			<Overlay
				open={actionsOpen}
				onClose={closeActions}
				title={provider.name}
				mode={desktop && mode === "mobile" ? "compact" : mode}
				size="small"
				mobilePresentation="sheet"
				closeLabel={t("app.close")}
			>
				<div className="grid gap-[var(--spacing-2)] p-[var(--spacing-4)]">
					{onDuplicate ? (
						<Button variant="ghost" onClick={() => runAction(onDuplicate)}>
							{t("models.duplicate")}
						</Button>
					) : null}
					<Button variant="ghost" onClick={() => runAction(onTest)}>
						{t("models.test")}
					</Button>
					<Button variant="danger" disabled={provider.isDefault} onClick={() => runAction(onDelete)}>
						{t(provider.isDefault ? "models.cannotDeleteDefault" : "models.delete")}
					</Button>
				</div>
			</Overlay>
		</li>
	);
}
