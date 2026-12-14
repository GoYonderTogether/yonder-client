import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import type { Provider } from "@yonder/protocol";
import { cn, IconButton, MENU_ITEM, MENU_SURFACE } from "@yonder/ui-components";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { MoreHorizontal } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { NetworkIcon, ProviderActivity } from "./provider-activity.tsx";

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
	const { mode } = useShellChrome();

	const [panel, setPanel] = useState<"actions" | "activity" | null>(null);

	if (provider.scope !== "user") return null;

	const configured = provider.keyConfigured || !!provider.endpointId;
	const status = !configured
		? t("models.notConfigured")
		: !provider.enabled
			? t("models.disabled")
			: provider.deviceStatus === "offline"
				? t("models.deviceUnavailableShort")
				: null;
	const model = provider.defaultModel ?? (provider.models.length === 1 ? provider.models[0] : null);
	const actions = [
		{ label: t("models.activity"), run: () => setPanel("activity") },
		{ label: t("models.test"), run: onTest },
		...(onDuplicate ? [{ label: t("models.duplicate"), run: onDuplicate }] : []),
		{
			label: t(provider.isDefault ? "models.cannotDeleteDefault" : "models.delete"),
			run: onDelete,
			disabled: provider.isDefault,
			danger: true,
		},
	];
	const more = t("models.moreActions");
	return (
		<ProviderItem
			name={provider.name}
			channels={provider.transports?.length ? provider.transports : [provider.origin]}
			deviceName={provider.deviceName}
			model={model}
			notice={notice}
			status={status}
			onEdit={onEdit}
		>
			{mode === "mobile" ? (
				<IconButton
					size="sm"
					aria-label={more}
					aria-description={provider.name}
					aria-expanded={panel === "actions"}
					aria-haspopup="dialog"
					onClick={() => setPanel("actions")}
				>
					<MoreHorizontal size={16} aria-hidden />
				</IconButton>
			) : (
				<DropdownMenu.Root modal={false}>
					<DropdownMenu.Trigger asChild>
						<IconButton size="sm" aria-label={more} aria-description={provider.name} title={more}>
							<MoreHorizontal size={16} aria-hidden />
						</IconButton>
					</DropdownMenu.Trigger>
					<DropdownMenu.Portal>
						<DropdownMenu.Content
							align="end"
							sideOffset={4}
							collisionPadding={8}
							aria-label={provider.name}
							className={cn(
								MENU_SURFACE,
								"z-[var(--z-overlay)] min-w-[var(--width-menu)] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto",
							)}
						>
							{actions.map((action) => (
								<DropdownMenu.Item
									key={action.label}
									disabled={!!action.disabled}
									onSelect={action.run}
									className={cn(
										MENU_ITEM,
										"cursor-pointer outline-none data-[highlighted]:bg-[var(--color-bg-hover)] data-[disabled]:cursor-not-allowed data-[disabled]:opacity-[var(--opacity-disabled)]",
										action.danger && "text-[var(--color-danger)]",
									)}
								>
									{action.label}
								</DropdownMenu.Item>
							))}
						</DropdownMenu.Content>
					</DropdownMenu.Portal>
				</DropdownMenu.Root>
			)}
			<Overlay
				open={panel !== null}
				onClose={() => setPanel(null)}
				title={panel === "activity" ? [provider.name, t("models.activity")].join(" · ") : provider.name}
				mode={mode}
				mobilePresentation="sheet"
				closeLabel={t("app.close")}
			>
				{panel === "activity" ? (
					<ProviderActivity provider={provider} />
				) : (
					<div className="p-[var(--spacing-2)]">
						{actions.map((action) => (
							<button
								type="button"
								key={action.label}
								disabled={!!action.disabled}
								onClick={() => {
									setPanel(null);
									action.run();
								}}
								className={cn(MENU_ITEM, "min-h-[var(--row-height)]", action.danger && "text-[var(--color-danger)]")}
							>
								{action.label}
							</button>
						))}
					</div>
				)}
			</Overlay>
		</ProviderItem>
	);
}

export function ProviderItem({
	stackModel = false,
	name,
	channels,
	deviceName,
	model,
	status,
	notice = null,
	onEdit,
	children,
}: {
	stackModel?: boolean;
	name: string;
	channels: string[];
	deviceName?: string | null | undefined;
	model: string | null | undefined;
	status?: string | null;
	notice?: boolean | null;
	onEdit?: (() => void) | undefined;
	children: ReactNode;
}) {
	const { t } = useTranslation();
	const label = useId();
	const title = (
		<>
			<NetworkIcon channels={channels} deviceName={deviceName} />
			<span className="min-w-0 flex-1">
				<span id={label} className="block truncate text-body" title={name}>
					{name}
				</span>
				{stackModel && model ? (
					<span className="block truncate text-caption text-[var(--color-text-tertiary)]" title={model}>
						{model}
					</span>
				) : null}
			</span>
			{notice !== null ? (
				<span
					role="status"
					className={cn("text-caption", notice ? "text-[var(--color-success)]" : "text-[var(--color-danger)]")}
				>
					{t(notice ? "models.testPassed" : "models.testFailed")}
				</span>
			) : status ? (
				<span className="text-caption text-[var(--color-text-secondary)]">{status}</span>
			) : null}
			{!stackModel && model ? (
				<span className="max-w-[42%] truncate text-caption text-[var(--color-text-tertiary)]" title={model}>
					{model}
				</span>
			) : null}
		</>
	);
	const row =
		"flex min-w-0 flex-1 items-center gap-[var(--spacing-2)] min-h-[var(--row-height)] py-[var(--spacing-2)] text-start";
	return (
		<li className="flex flex-wrap items-center gap-[var(--spacing-2)] border-b border-[var(--color-border-subtle)] ps-[var(--spacing-4)] pe-[var(--spacing-2)] last:border-b-0">
			{onEdit ? (
				<button
					type="button"
					aria-label={t("models.editAction")}
					aria-describedby={label}
					className={cn(
						row,
						"rounded-[var(--radius-control)] hover:bg-[var(--color-bg-hover)] focus-visible:outline-[var(--color-accent)]",
					)}
					onClick={onEdit}
				>
					{title}
				</button>
			) : (
				<div className={row}>{title}</div>
			)}
			{children}
		</li>
	);
}
