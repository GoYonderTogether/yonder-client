import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import type { Provider } from "@yonder/protocol";
import { cn, IconButton, ListRow, ListValue, MENU_ITEM, MENU_SURFACE } from "@yonder/ui-components";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { MoreHorizontal } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { NetworkIcon, ProviderActivity } from "./provider-activity.tsx";

export function ProviderRow({
	provider,
	onEdit,
	onDuplicate,
	onTest,
	onDelete,
}: {
	provider: Provider;
	onEdit?: (() => void) | undefined;
	onDuplicate?: (() => void) | undefined;
	onTest: () => Promise<{ ok: boolean }>;
	onDelete: () => void;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();

	const [panel, setPanel] = useState<"actions" | "activity" | null>(null);

	// A test result belongs to this row, not to the next provider or an edited connection.
	const [test, setTest] = useState<boolean | "busy" | null>(null);
	async function check() {
		if (test === "busy") return;
		setTest("busy");
		try {
			setTest((await onTest()).ok);
		} catch {
			setTest(false);
		}
	}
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
		{ label: t("models.test"), run: check, disabled: test === "busy" },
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
			notice={status || test === "busy" ? null : test}
			status={test === "busy" ? t("app.loading") : status}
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
										"data-[highlighted]:bg-[var(--color-bg-hover)]",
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
	const leading = <NetworkIcon channels={channels} deviceName={deviceName} />;
	const title = (
		<span id={label} title={name}>
			{name}
		</span>
	);
	const trailing =
		notice !== null || status || (!stackModel && model) ? (
			<span className="flex min-w-0 flex-col items-end text-caption">
				{notice !== null ? (
					<span role="status" className={notice ? "text-[var(--color-success)]" : "text-[var(--color-danger)]"}>
						{t(notice ? "models.testPassed" : "models.testFailed")}
					</span>
				) : status ? (
					<span className="text-[var(--color-text-secondary)]">{status}</span>
				) : null}
				{!stackModel && model ? (
					<span className="max-w-full truncate text-[var(--color-text-tertiary)]" title={model}>
						{model}
					</span>
				) : null}
			</span>
		) : null;
	if (onEdit)
		return (
			<ListRow
				aria-label={t("models.editAction")}
				aria-describedby={label}
				leading={leading}
				title={title}
				subtitle={
					stackModel && model ? (
						<span className="block truncate text-caption" title={model}>
							{model}
						</span>
					) : null
				}
				trailing={trailing}
				endAction={children}
				onClick={onEdit}
			/>
		);
	return <ListValue leading={leading} title={title} value={trailing} endAction={children} />;
}
