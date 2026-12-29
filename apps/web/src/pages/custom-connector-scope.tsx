import { type CustomConnectorManifest, type CustomConnectorToolSpec, customRecordScope } from "@yonder/protocol";
import { Checkbox } from "@yonder/ui-components";
import { useTranslation } from "react-i18next";
import { customWakeReasons } from "../lib/custom-connector-access.ts";
import "./custom-connector-scope.css";

function CustomSyncSummary({
	manifest,
	conditional = false,
}: {
	manifest: CustomConnectorManifest;
	conditional?: boolean;
}) {
	const { t } = useTranslation();
	const seconds = manifest.poll?.everySeconds;
	if (!seconds) return null;
	const interval =
		seconds === 3600
			? t("connectors.requestCustomHour")
			: seconds % 3600 === 0
				? t("connectors.requestCustomHours", { hours: seconds / 3600 })
				: seconds === 60
					? t("connectors.requestCustomMinute")
					: seconds % 60 === 0
						? t("connectors.requestCustomMinutes", { minutes: seconds / 60 })
						: t("connectors.requestCustomSeconds", { seconds });
	return (
		<p className="custom-sync-summary">
			{t(conditional ? "connectors.requestCustomIfSync" : "connectors.requestCustomSync", { interval })}
			{customRecordScope(manifest).recordEvents?.length ? <> {t("connectors.requestCustomArchive")}</> : null}
		</p>
	);
}

/** Package descriptions may describe an automatic sync the owner just turned off. */
export function CustomScopeIntro({
	manifest,
	detail,
	allowed,
}: {
	manifest: CustomConnectorManifest;
	detail: string;
	allowed?: string[] | undefined;
}) {
	const { t } = useTranslation();
	if (manifest.poll && allowed && !allowed.includes(manifest.poll.tool)) {
		return (
			<>
				<p className="custom-sync-summary">{t("connectors.requestCustomNoSync")}</p>
				{detail && (
					<details className="mb-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
						<summary className="cursor-pointer">{t("connectors.requestCustomOriginal")}</summary>
						<p>{detail}</p>
					</details>
				)}
			</>
		);
	}
	return (
		<>
			<CustomSyncSummary manifest={manifest} conditional={!allowed} />
			{detail && <p className="interaction-card-detail text-caption text-[var(--color-text-secondary)]">{detail}</p>}
		</>
	);
}

interface Choice {
	allowed: string[];
	wake: boolean;
	disabled: boolean;
	toggle: (tool: string) => void;
	onWake: () => void;
}

/** The card describes what is requested. The desktop handoff shows only the choices made in the browser. */
export function CustomConnectorScope({
	manifest,
	choice,
	granted,
}: {
	manifest: CustomConnectorManifest;
	choice?: Choice;
	granted?: { allowedTools: string[]; allowWake: boolean };
}) {
	const { t } = useTranslation();
	const tools = manifest.tools.filter((tool) => !granted || granted.allowedTools.includes(tool.name));
	const poll = manifest.poll;
	const pollTool = tools.find((tool) => tool.name === poll?.tool);
	const queries = tools.filter((tool) => tool !== pollTool && tool.mode === "query");
	const changes = tools.filter((tool) => tool !== pollTool && tool.mode === "act");
	const reasons = customWakeReasons(manifest, choice?.allowed ?? granted?.allowedTools ?? []);
	const renderTool = (tool: CustomConnectorToolSpec, title?: string) => {
		const description = tool.description || tool.name;
		const label = title ? (
			<>
				<span className="block font-medium">{title}</span>
				<span className="block text-caption text-[var(--color-text-secondary)]">
					{choice && !choice.allowed.includes(tool.name)
						? t("connectors.requestCustomIfEnabled", { description })
						: description}
				</span>
			</>
		) : (
			description
		);
		return (
			<li key={tool.name} data-list-row="">
				{choice ? (
					<Checkbox
						className="custom-scope-choice"
						checked={choice.allowed.includes(tool.name)}
						disabled={choice.disabled}
						onChange={() => choice.toggle(tool.name)}
					>
						{label}
					</Checkbox>
				) : (
					label
				)}
			</li>
		);
	};
	return (
		<div className="custom-scope">
			{queries.length > 0 && (
				<div>
					<p className="custom-scope-label">{t("connectors.requestCustomQuery")}</p>
					<ul className={choice ? undefined : "list-disc ps-[var(--spacing-5)]"}>
						{queries.map((tool) => renderTool(tool))}
					</ul>
				</div>
			)}
			{changes.length > 0 && (
				<div>
					<p className="custom-scope-label">{t("connectors.requestCustomWrite")}</p>
					<ul className={choice ? undefined : "list-disc ps-[var(--spacing-5)]"}>
						{changes.map((tool) => renderTool(tool))}
					</ul>
				</div>
			)}
			{poll && pollTool && (
				<div>
					<ul>{renderTool(pollTool, t("connectors.requestCustomPoll"))}</ul>
				</div>
			)}
			{reasons.length > 0 && (choice || granted?.allowWake) && (
				<div>
					{choice ? (
						<Checkbox
							className="custom-scope-choice font-medium"
							checked={choice.wake}
							disabled={choice.disabled}
							onChange={choice.onWake}
						>
							{t("connectors.requestCustomWake")}
						</Checkbox>
					) : (
						<p className="font-medium">{t("connectors.requestCustomWake")}</p>
					)}
					<ul className="list-disc ps-[var(--spacing-5)]">
						{reasons.map((reason) => (
							<li key={reason}>{reason}</li>
						))}
					</ul>
					<p className="custom-scope-note text-balance">{t("connectors.requestCustomWakeNote")}</p>
					<details className="text-caption text-[var(--color-text-secondary)]">
						<summary className="cursor-pointer">{t("connectors.requestCustomWakeScope")}</summary>
						<p>{t("connectors.requestCustomWakeWindow")}</p>
					</details>
				</div>
			)}
		</div>
	);
}
