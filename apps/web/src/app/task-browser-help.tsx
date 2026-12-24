// Adapted from Tencent BrowserSkill ext-v0.4.2 HelpRequestOverlay.tsx (MIT).
// Attribution and license: /licenses/BrowserSkill.txt
import { Button, IconButton, Logo, TextInput } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TaskBrowserSession } from "../lib/task-browser.ts";
import "./task-browser-help.css";

export type HelpAnswer = "approve" | "decline" | "return";
type Request = NonNullable<TaskBrowserSession["handoff"]>;

export function TaskBrowserHelp({
	request,
	working,
	onAnswer,
}: {
	request: Request;
	working: boolean;
	onAnswer: (answer: HelpAnswer, note?: string) => void;
}) {
	const { t } = useTranslation();
	const [note, setNote] = useState("");
	const [collapsed, setCollapsed] = useState(false);
	const requested = request.status === "requested";
	const actions = (
		<div className="task-browser-help-actions">
			{requested ? (
				<Button size="sm" variant="secondary" disabled={working} onClick={() => onAnswer("decline")}>
					{t("nav.browserHelpCancel")}
				</Button>
			) : null}
			<Button
				size="sm"
				variant="primary"
				disabled={working}
				onClick={() => onAnswer(requested ? "approve" : "return", requested ? undefined : note.trim() || undefined)}
			>
				{t(requested ? "nav.takeOverBrowser" : "nav.browserHelpContinue")}
			</Button>
		</div>
	);
	const title = t("nav.browserHelpTitle");
	return (
		<section
			className="task-browser-help"
			data-task-browser-help
			data-collapsed={collapsed || undefined}
			aria-label={title}
		>
			<div className="task-browser-help-header">
				<Logo size={ICON_SIZE.md} />
				<span className="task-browser-help-title">{title}</span>
				<IconButton
					size="sm"
					aria-expanded={!collapsed}
					aria-label={t(collapsed ? "nav.browserHelpExpand" : "nav.browserHelpCollapse")}
					onClick={() => setCollapsed((value) => !value)}
				>
					<ChevronDown size={ICON_SIZE.md} aria-hidden="true" />
				</IconButton>
			</div>
			{collapsed ? (
				actions
			) : (
				<div className="task-browser-help-body">
					<p>{request.reason}</p>
					{!requested ? (
						<TextInput
							fieldSize="sm"
							aria-label={t("nav.browserHelpNoteLabel")}
							placeholder={t("nav.browserHelpNotePlaceholder")}
							maxLength={500}
							value={note}
							onChange={(event) => setNote(event.currentTarget.value)}
						/>
					) : null}
					{actions}
				</div>
			)}
		</section>
	);
}
