import { Button, EmptyState, ListGroup, ListRow, SearchInput } from "@yonder/ui-components";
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
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChatGptProviderEditor } from "./chatgpt-provider-editor.tsx";
import type { ChatGptProvider, ChatGptProviderAdapter } from "./chatgpt-provider-settings.ts";
import { ChatGptQuotaButton } from "./chatgpt-quota.tsx";
import { conflictLines, deleteErrorMessage, ProviderDeleteConflict } from "./provider-detail-sections.tsx";
import { ProviderEditor } from "./provider-editor.tsx";
import {
	isLegacyDeviceProvider,
	localProviderBinding,
	type ProviderAddFailure,
	type ProviderPreset,
	type RegisterLocalProviderEndpoint,
} from "./provider-helpers.ts";
import { ProviderRow } from "./provider-row.tsx";
import { FallbackModelSection, parseScenePage, SceneModelPage, ScenesSection } from "./scenes-section.tsx";

const PRESETS: ProviderPreset[] = [
	{ id: "custom", name: "", baseUrl: "", models: "", keyUrl: null },
	{
		id: "deepseek",
		name: "DeepSeek",
		baseUrl: "https://api.deepseek.com",
		models: "deepseek-flash",
		keyUrl: "https://platform.deepseek.com/api_keys",
		website: "https://www.deepseek.com",
	},
];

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
	if (page === "default") return <FallbackModelSection localModels={localModels} />;
	return page ? <ProviderSettings {...props} /> : <ModelSettingsHome onOpenPage={onOpenPage} />;
}

function ModelSettingsHome({ onOpenPage }: Pick<ModelsSectionProps, "onOpenPage">) {
	const { t } = useTranslation();
	const providers = useProviders();
	const current = findModelChoice(modelChoices(providers.data), defaultChoiceId(providers.data));
	return (
		<div>
			<ListGroup>
				<ListRow
					title={t("models.fallbackTitle")}
					trailing={current?.name}
					chevron
					onClick={() => onOpenPage("default")}
				/>
			</ListGroup>
			<ScenesSection onOpenPage={onOpenPage} />
			<ListGroup>
				<ListRow title={t("models.suppliers")} chevron onClick={() => onOpenPage("suppliers")} />
			</ListGroup>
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
	const [preset, setPreset] = useState<ProviderPreset | null>(null);
	const [notice, setNotice] = useState<{ id: string; ok: boolean } | null>(null);
	const [deleting, setDeleting] = useState<string | null>(null);
	const [deleteConflict, setDeleteConflict] = useState<{ id: string; lines: string[] } | null>(null);
	const [search, setSearch] = useState("");
	const [local, setLocal] = useState<ChatGptProvider | null>();
	const [localError, setLocalError] = useState(false);
	const [retry, setRetry] = useState(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: Clicking Retry must start a new native read.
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
		const unsubscribe = chatGptProvider.subscribe(read);
		read();
		return () => {
			active = false;
			unsubscribe();
		};
	}, [chatGptProvider, retry]);
	const retryLocal = () => {
		setLocalError(false);
		setRetry((attempt) => attempt + 1);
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
	if (page === "add") {
		if (preset)
			return (
				<ProviderEditor
					{...location}
					key={preset.id}
					preset={preset}
					onAddFailure={onAddFailure}
					onDirtyChange={onDirtyChange}
					onChangePreset={() => setPreset(null)}
					onDone={() => {
						onDirtyChange?.(false);
						setPreset(null);
						onOpenPage("suppliers");
					}}
				/>
			);
		return (
			<ListGroup title={t("models.choose")}>
				{chatGptProvider ? (
					<ListRow title="OpenAI" chevron onClick={() => onOpenPage(local?.saved ? "edit-openai" : "add-openai")} />
				) : null}
				{PRESETS.map((entry) => (
					<ListRow
						key={entry.id}
						title={entry.id === "custom" ? t("models.custom") : entry.name}
						subtitle={entry.baseUrl || undefined}
						chevron
						onClick={() => setPreset(entry)}
					/>
				))}
			</ListGroup>
		);
	}
	if (page?.startsWith("edit-")) {
		const provider = userProviders.find((item) => item.id === page.slice(5));
		return provider && !isLegacyDeviceProvider(provider) ? (
			<ProviderEditor
				{...location}
				key={provider.id}
				provider={provider}
				onDirtyChange={onDirtyChange}
				onDone={() => {
					onDirtyChange?.(false);
					onOpenPage("suppliers");
				}}
			/>
		) : (
			<p role="status">{providers.isLoading ? t("app.loading") : t("errors.not_found")}</p>
		);
	}
	if (page?.startsWith("duplicate-")) {
		const provider = userProviders.find((item) => item.id === page.slice(10));
		return provider && !isLegacyDeviceProvider(provider) ? (
			<ProviderEditor
				{...location}
				key={`duplicate-${provider.id}`}
				preset={{
					id: "copy",
					name: t("models.copyName", { name: provider.name }),
					baseUrl: provider.baseUrl,
					models: provider.models.join(", "),
					protocol: provider.protocol,
					target: localProviderBinding(provider),
					note: provider.note ?? null,
					website: provider.website ?? null,
					keyUrl: null,
				}}
				onDirtyChange={onDirtyChange}
				onDone={() => {
					onDirtyChange?.(false);
					onOpenPage("suppliers");
				}}
			/>
		) : (
			<p role="status">{providers.isLoading ? t("app.loading") : t("errors.not_found")}</p>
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
		[local.name, local.note, ...local.accounts.flatMap(({ models }) => models.map(({ label }) => label))].some(
			(value) => value?.toLowerCase().includes(query),
		);
	const total = userProviders.length + Number(local?.saved ?? false);
	return (
		<div className="flex flex-col gap-[var(--spacing-4)]">
			<div className="flex items-center gap-[var(--spacing-2)]">
				<div className="min-w-0 flex-1">
					<SearchInput
						placeholder={t("models.search")}
						value={search}
						onChange={(event) => setSearch(event.target.value)}
					/>
				</div>
				<Button
					variant="primary"
					onClick={() => {
						setPreset(null);
						onOpenPage("add");
					}}
				>
					<span className="inline-flex items-center gap-[var(--spacing-2)]">
						<Plus size={16} aria-hidden="true" />
						{t("models.add")}
					</span>
				</Button>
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
			{providers.data && (!chatGptProvider || local !== undefined || localError) && total === 0 ? (
				<EmptyState variant="inline" title={t("models.empty")} />
			) : null}
			{total > 0 && filtered.length === 0 && !localMatches ? (
				<EmptyState variant="inline" title={t("models.noMatches")} />
			) : null}
			{filtered.length > 0 || localMatches ? (
				<ListGroup>
					{localMatches ? (
						<ListRow
							title={local.name}
							subtitle={local.note ?? undefined}
							trailing={[
								t("models.chatGpt.local"),
								t("models.modelCount", {
									count: local.accounts.reduce((count, account) => count + account.models.length, 0),
								}),
							].join(" · ")}
							chevron
							onClick={() => onOpenPage("edit-openai")}
						/>
					) : null}
					{localMatches &&
					chatGptProvider &&
					local.selectedAccountId &&
					local.accounts.some((a) => a.id === local.selectedAccountId) ? (
						<li className="px-[var(--spacing-3)]">
							<ChatGptQuotaButton adapter={chatGptProvider} accountId={local.selectedAccountId} />
						</li>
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
								setDeleting(provider.id);
							}}
						/>
					))}
				</ListGroup>
			) : null}
			{deleting ? (
				<ConfirmDialog
					open
					title={t("models.deleteConfirm", { name: userProviders.find((item) => item.id === deleting)?.name ?? "" })}
					body={t("models.deleteBody")}
					confirmLabel={t("models.delete")}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					busy={actions.remove.isPending}
					{...(actions.remove.isError ? { error: deleteErrorMessage(actions.remove.error, t) } : {})}
					onCancel={() => setDeleting(null)}
					onConfirm={() => {
						actions.remove.mutate(deleting, {
							onSuccess: () => setDeleting(null),
							onError: (cause) => {
								// A refused delete lists where the provider is still used, as the server said. Any
								// other failure stays in the dialog with its own sentence, so nothing is swallowed.
								if (deleteErrorMessage(cause, t) === t("models.deleteBlocked")) {
									setDeleteConflict({ id: deleting, lines: conflictLines(cause, t) });
									setDeleting(null);
								}
							},
						});
					}}
				/>
			) : null}
			{deleteConflict ? (
				<ProviderDeleteConflict
					provider={userProviders.find((item) => item.id === deleteConflict.id) as (typeof userProviders)[number]}
					lines={deleteConflict.lines}
					onClose={() => setDeleteConflict(null)}
				/>
			) : null}
		</div>
	);
}
