import type { Provider } from "@yonder/protocol";
import { Button, EmptyState, IconButton, ListGroup, ListRow, SearchInput } from "@yonder/ui-components";
import {
	defaultChoiceId,
	findModelChoice,
	type ModelChoice,
	modelChoices,
	useDevices,
	useProviderActions,
	useProviders,
} from "@yonder/ui-data";
import { ConfirmDialog } from "@yonder/ui-shell";
import { Plus } from "lucide-react";
import { type ComponentProps, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AdvancedModelsRow } from "../../shared/index.ts";
import { ChatGptProviderEditor } from "./chatgpt-provider-editor.tsx";
import type { ChatGptProvider, ChatGptProviderAdapter } from "./chatgpt-provider-settings.ts";
import { ChatGptQuotaButton } from "./chatgpt-quota.tsx";
import { conflictLines, deleteErrorMessage, ProviderDeleteConflict } from "./provider-detail-sections.tsx";
import { ProviderEditor } from "./provider-editor.tsx";
import {
	isLegacyDeviceProvider,
	localProviderBinding,
	type ProviderAddFailure,
	type RegisterLocalProviderEndpoint,
} from "./provider-helpers.ts";
import { ProviderItem, ProviderRow } from "./provider-row.tsx";
import { FallbackModelSection, parseScenePage, SceneModelPage, ScenesSection } from "./scenes-section.tsx";

type ModelsSectionProps = {
	page: string | null;
	onOpenPage: (page: string | null) => void;
	onDirtyChange?: ((dirty: boolean) => void) | undefined;
	registerEndpoint?: RegisterLocalProviderEndpoint | undefined;
	onAddFailure?: ProviderAddFailure | undefined;
	chatGptProvider?: ChatGptProviderAdapter | undefined;
	localModels?: readonly ModelChoice[] | undefined;
};

export function ModelsSection(props: ModelsSectionProps) {
	const { page, onOpenPage, localModels } = props;
	const scene = parseScenePage(page);
	if (scene) return <SceneModelPage key={scene} scene={scene} localModels={localModels} />;
	if (page === "default" || page === "subtask")
		return <FallbackModelSection key={page} subtask={page === "subtask"} localModels={localModels} />;
	return page ? <ProviderSettings {...props} /> : <ModelSettingsHome onOpenPage={onOpenPage} />;
}

function ModelSettingsHome({ onOpenPage }: Pick<ModelsSectionProps, "onOpenPage">) {
	const { t } = useTranslation();
	// Refresh on mount so reopened settings reflect saved order & online status; avoid aggressive 15s polling.
	const providers = useProviders({ liveDevices: true });
	const [advanced, setAdvanced] = useState(false);
	const list = providers.data;
	const roles = list?.subtaskModelOrder !== undefined;
	const choices = modelChoices(list);
	const current = findModelChoice(choices, defaultChoiceId(list));
	const subtask = findModelChoice(choices, list?.subtaskModelOrder?.[0] ?? list?.baselineChoice);
	return (
		<div className="flex flex-col gap-[var(--spacing-4)]">
			<ListGroup>
				<ListRow
					title={t(roles ? "models.primaryTitle" : "models.fallbackTitle")}
					trailing={current?.name}
					chevron
					onClick={() => onOpenPage("default")}
				/>
				{roles && (
					<ListRow
						title={t("models.subtaskTitle")}
						trailing={subtask?.name ?? t("models.order.unavailable")}
						chevron
						onClick={() => onOpenPage("subtask")}
					/>
				)}
			</ListGroup>
			{list && !roles && <ScenesSection onOpenPage={onOpenPage} />}
			<ListGroup>
				<ListRow title={t("models.suppliers")} chevron onClick={() => onOpenPage("suppliers")} />
				{roles && <AdvancedModelsRow expanded={advanced} toggle={() => setAdvanced(!advanced)} />}
			</ListGroup>
			{roles && advanced && <ScenesSection onOpenPage={onOpenPage} />}
		</div>
	);
}

function ProviderSettings({
	page,
	onOpenPage,
	onDirtyChange,
	registerEndpoint,
	onAddFailure,
	chatGptProvider,
}: ModelsSectionProps) {
	const { t } = useTranslation();
	const devices = useDevices();
	const location = { devices: devices.data?.items, registerEndpoint };
	const providers = useProviders({ liveDevices: page === "suppliers" });
	const actions = useProviderActions();
	const [notice, setNotice] = useState<{ id: string; ok: boolean } | null>(null);
	const [deleting, setDeleting] = useState<Provider | null>(null);
	const [deleteConflict, setDeleteConflict] = useState<{ provider: Provider; lines: string[] } | null>(null);
	const [search, setSearch] = useState("");
	const [local, setLocal] = useState<ChatGptProvider | null>();
	const [localError, setLocalError] = useState(false);
	const readLocal = useRef<(() => void) | null>(null);
	useEffect(() => {
		if (!chatGptProvider) return;
		let active = true;
		let revision = 0;
		const read = () => {
			const current = ++revision;
			void chatGptProvider.read().then(
				(value) => {
					if (!active || current !== revision) return;
					setLocal(value);
					setLocalError(false);
				},
				() => {
					if (active && current === revision) setLocalError(true);
				},
			);
		};
		readLocal.current = read;
		const unsubscribe = chatGptProvider.subscribe(read);
		read();
		return () => {
			active = false;
			readLocal.current = null;
			unsubscribe();
		};
	}, [chatGptProvider]);
	const retryLocal = () => {
		setLocalError(false);
		readLocal.current?.();
	};
	const userProviders = providers.data?.items.filter((provider) => provider.scope === "user") ?? [];
	if (page === "add-openai" || page === "edit-openai") {
		if (!chatGptProvider) return <p role="status">{t("errors.not_found")}</p>;
		if (localError)
			return (
				<Button variant="link" onClick={retryLocal}>
					{t("app.retry")}
				</Button>
			);
		if (local === undefined) return <p role="status">{t("app.loading")}</p>;
		return (
			<ChatGptProviderEditor
				key={page}
				adapter={chatGptProvider}
				provider={local}
				onChange={setLocal}
				onDone={() => onOpenPage("suppliers")}
				onDirtyChange={onDirtyChange}
			/>
		);
	}
	if (page === "add" || page?.startsWith("edit-") || page?.startsWith("duplicate-")) {
		let editor: Pick<ComponentProps<typeof ProviderEditor>, "preset" | "provider" | "onAddFailure">;
		if (page === "add") {
			if (registerEndpoint && devices.isLoading) return <p role="status">{t("app.loading")}</p>;
			editor = { onAddFailure };
		} else {
			const id = page.slice(page.indexOf("-") + 1);
			const provider = userProviders.find((item) => item.id === id);
			if (!provider || isLegacyDeviceProvider(provider))
				return <p role="status">{providers.isLoading ? t("app.loading") : t("errors.not_found")}</p>;
			editor = page.startsWith("edit-")
				? { provider }
				: {
						preset: {
							id: "copy",
							name: t("models.copyName", { name: provider.name }),
							baseUrl: provider.baseUrl,
							models: provider.models.join(", "),
							protocol: provider.protocol,
							target: localProviderBinding(provider),
							note: provider.note ?? null,
							website: provider.website ?? null,
							keyUrl: null,
						},
					};
		}
		return (
			<ProviderEditor
				{...location}
				key={page}
				{...editor}
				onDirtyChange={onDirtyChange}
				onDone={() => {
					onDirtyChange?.(false);
					onOpenPage("suppliers");
				}}
			/>
		);
	}
	const query = search.trim().toLowerCase();
	const filtered = userProviders.filter((provider) =>
		[
			provider.name,
			provider.note,
			provider.website,
			provider.origin !== "device" && provider.baseUrl,
			...provider.models,
		].some((value) => typeof value === "string" && value.toLowerCase().includes(query)),
	);
	const localMatches =
		local?.saved &&
		[
			local.name,
			local.note,
			"chatgpt codex",
			...local.accounts.flatMap(({ models }) => models.map(({ label }) => label)),
		].some((value) => value?.toLowerCase().includes(query));
	const connect =
		chatGptProvider && local !== undefined && !local?.saved && !localError && "openai chatgpt codex".includes(query);
	const total = userProviders.length + Number(local?.saved ?? false);
	return (
		<div className="flex flex-col gap-[var(--spacing-4)]">
			<div className="flex items-center gap-[var(--spacing-2)]">
				<SearchInput
					className="min-w-0 flex-1"
					placeholder={t("models.search")}
					value={search}
					onChange={(event) => setSearch(event.target.value)}
				/>
				<IconButton
					variant="primary"
					aria-label={t("models.add")}
					title={t("models.add")}
					onClick={() => onOpenPage("add")}
				>
					<Plus size={18} aria-hidden="true" />
				</IconButton>
			</div>
			{providers.isLoading ? <p role="status">{t("app.loading")}</p> : null}
			{providers.isError ? (
				<Button variant="link" onClick={() => void providers.refetch()}>
					{t("app.retry")}
				</Button>
			) : null}
			{localError ? (
				<Button variant="link" onClick={retryLocal}>
					{t("models.chatGpt.retry")}
				</Button>
			) : null}
			{providers.data && (!chatGptProvider || local !== undefined || localError) && !connect && total === 0 ? (
				<EmptyState variant="inline" title={t("models.empty")} />
			) : null}
			{!connect && total > 0 && filtered.length === 0 && !localMatches ? (
				<EmptyState variant="inline" title={t("models.noMatches")} />
			) : null}
			{connect ? (
				<ListGroup>
					<ListRow
						title={t("models.chatGpt.connect")}
						subtitle={t("models.chatGpt.intro")}
						chevron
						onClick={() => onOpenPage("add-openai")}
					/>
				</ListGroup>
			) : null}
			{filtered.length > 0 || localMatches ? (
				<ListGroup>
					{localMatches ? (
						<ProviderItem
							stackModel
							name={local.name}
							channels={["device"]}
							model={["ChatGPT / Codex", local.selectedModel].filter(Boolean).join(" · ")}
							onEdit={() => onOpenPage("edit-openai")}
						>
							{chatGptProvider &&
							local.selectedAccountId &&
							local.accounts.some((a) => a.id === local.selectedAccountId && a.status !== "needs_reauth") ? (
								<ChatGptQuotaButton adapter={chatGptProvider} accountId={local.selectedAccountId} />
							) : null}
						</ProviderItem>
					) : null}
					{filtered.map((provider) => (
						<ProviderRow
							key={provider.id}
							provider={provider}
							notice={notice?.id === provider.id ? notice.ok : null}
							onEdit={isLegacyDeviceProvider(provider) ? undefined : () => onOpenPage(`edit-${provider.id}`)}
							onDuplicate={isLegacyDeviceProvider(provider) ? undefined : () => onOpenPage(`duplicate-${provider.id}`)}
							onTest={() => {
								setNotice(null);
								actions.test.mutate(
									{ id: provider.id },
									{
										onSuccess: (result) => setNotice({ id: provider.id, ok: result.ok }),
										onError: () => setNotice({ id: provider.id, ok: false }),
									},
								);
							}}
							onDelete={() => {
								setDeleteConflict(null);
								setDeleting(provider);
							}}
						/>
					))}
				</ListGroup>
			) : null}
			{deleting ? (
				<ConfirmDialog
					open
					title={t("models.deleteConfirm", { name: deleting.name })}
					body={t("models.deleteBody")}
					compact
					confirmLabel={t("models.deleteAction")}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					busy={actions.remove.isPending}
					{...(actions.remove.isError ? { error: deleteErrorMessage(actions.remove.error, t) } : {})}
					onCancel={() => setDeleting(null)}
					onConfirm={() => {
						actions.remove.mutate(deleting.id, {
							onSuccess: () => setDeleting(null),
							onError: (cause) => {
								// A refused delete lists where the provider is still used, as the server said. Any
								// other failure stays in the dialog with its own sentence, so nothing is swallowed.
								if (deleteErrorMessage(cause, t) === t("models.deleteBlocked")) {
									setDeleteConflict({ provider: deleting, lines: conflictLines(cause, t) });
									setDeleting(null);
								}
							},
						});
					}}
				/>
			) : null}
			{deleteConflict ? <ProviderDeleteConflict {...deleteConflict} onClose={() => setDeleteConflict(null)} /> : null}
		</div>
	);
}
