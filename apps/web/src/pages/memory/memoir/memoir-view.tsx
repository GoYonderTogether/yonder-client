import { Button, IconButton, Menu } from "@yonder/ui-components";
import { useBot, useConversations, useMe, useMemoryFileActions } from "@yonder/ui-data";
import { MAIN_CONVERSATION } from "@yonder/ui-shell";
import { MoreHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { requestPreset } from "../../../app/draft-preset.ts";
import type { PreviewFile } from "../../../preview/file-kind.ts";
import { primaryConversation } from "../../conversation-presentation.tsx";
import { EntityText } from "../memory-entity-link.tsx";
import { useOpenMemoryFile } from "../memory-file-detail.tsx";
import { MemoryThumb } from "../memory-media.tsx";
import {
	type MemoirChange,
	type MemoirPeriod,
	type MemoirPhoto,
	type MemoirTheme,
	memoirThemeAnchor,
} from "./memoir-data.ts";

export function CategoryLabel({ category, label }: { category: string; label?: string }) {
	const { t } = useTranslation();
	return (
		<span className="memoir-category" data-category={category}>
			<i aria-hidden />
			{label ?? t(`memory.memoirCategory_${category}`)}
		</span>
	);
}
export function MemoirPhotoView({ photo, onOpen }: { photo: MemoirPhoto; onOpen: (file: PreviewFile) => void }) {
	const { t } = useTranslation();
	return (
		<MemoryThumb
			media={{
				attachment: {
					id: photo.attachment,
					kind: "image",
					name: t("memory.memoirPhoto"),
					mimeType: "image/jpeg",
					size: 0,
				},
				durationMs: null,
			}}
			onOpen={onOpen}
			className="memoir-photo"
		/>
	);
}
export function MemoirQuote({ change, onEntry }: { change: MemoirChange; onEntry: (id: string) => void }) {
	const { t } = useTranslation();
	return (
		<figure
			className="memoir-quote"
			data-direction={change.fromOwner === true ? "out" : change.fromOwner === false ? "in" : "unknown"}
		>
			{change.group && change.fromOwner === false && change.sender ? (
				<figcaption>
					<EntityText text={change.sender} />
				</figcaption>
			) : null}
			{change.sourceUrl ? (
				<a href={change.sourceUrl} referrerPolicy="no-referrer" rel="noreferrer" className="memoir-bubble">
					<span>{change.quote}</span>
				</a>
			) : (
				<button type="button" className="memoir-bubble" onClick={() => onEntry(change.entry)}>
					<span>{change.quote}</span>
				</button>
			)}
			<figcaption>
				<time>{shortDate(change.date)}</time>
				<span className="sr-only">{t("memory.memoirOriginal")}</span>
			</figcaption>
		</figure>
	);
}
export const shortDate = (day: string) => day.slice(5, 10).split("-").map(Number).join(".");

export function MemoirView({
	period,
	themes,
	onEntry,
	onTimeline,
	onPhoto,
}: {
	period: MemoirPeriod;
	themes: MemoirTheme[];
	onEntry: (id: string) => void;
	onTimeline: () => void;
	onPhoto: (file: PreviewFile) => void;
}) {
	const { t } = useTranslation();
	const scroll = (id: string) =>
		document.getElementById(memoirThemeAnchor(id))?.scrollIntoView({ block: "start", behavior: "smooth" });
	return (
		<article className="memoir-view" aria-label={t("memory.memoir")}>
			<header className="memoir-period">
				<p className="memoir-period-date">
					{t(
						period.period.slice(5, 7) === "09" && period.period.slice(-5, -3) === "11"
							? "memory.memoirAutumnPeriod"
							: "memory.memoirPeriod",
						{
							year: period.period.slice(0, 4),
							from: Number(period.period.slice(5, 7)),
							to: Number(period.period.slice(-5, -3)),
						},
					)}
				</p>
				<h1>
					<EntityText text={period.title} />
				</h1>
				<p>{period.subtitle}</p>
				<div className="memoir-facts">
					{period.facts.slice(0, 3).map((f) => (
						<button type="button" key={f.theme} onClick={() => scroll(f.theme)}>
							<strong>{f.value}</strong>
							<span>{f.label}</span>
						</button>
					))}
				</div>
			</header>
			<div className="memoir-moments">
				{period.moments.slice(0, 3).map((m) => (
					<article className="memoir-moment" key={m.entry}>
						{m.cover ? (
							<div className="memoir-cover">
								<MemoirPhotoView photo={m.cover} onOpen={() => onEntry(m.entry)} />
							</div>
						) : null}
						<button type="button" className="memoir-moment-text" onClick={() => onEntry(m.entry)}>
							<h2>
								<EntityText text={m.title} />
							</h2>
							<p className="memoir-meta">
								{shortDate(m.date)}
								{m.place ? ` · ${m.place}` : ""}
							</p>
							<p>{m.line}</p>
						</button>
					</article>
				))}
			</div>
			<div className="memoir-themes">
				{themes.map((theme) => (
					<ThemeView key={theme.patternId} theme={theme} onEntry={onEntry} onPhoto={onPhoto} />
				))}
			</div>
			<Button variant="link" onClick={onTimeline}>
				{t("memory.memoirFullTimeline")} →
			</Button>
		</article>
	);
}
function ThemeView({
	theme,
	onEntry,
	onPhoto,
}: {
	theme: MemoirTheme;
	onEntry: (id: string) => void;
	onPhoto: (file: PreviewFile) => void;
}) {
	const { t } = useTranslation();
	const actions = useMemoryFileActions();
	const me = useMe().data;
	const bot = useBot();
	const conversations = useConversations();
	const navigate = useNavigate();
	const openFile = useOpenMemoryFile();
	const start = Date.parse(theme.period.slice(0, 10));
	const end = Date.parse(theme.period.slice(-10));
	const correct = () => {
		const main = primaryConversation(conversations.data?.items, bot?.id);
		if (!me || !main) return;
		requestPreset(me.member.id, main.id, t("memory.memoirCorrection", { title: theme.title }));
		navigate(`/messages/${MAIN_CONVERSATION}`);
	};
	const hide = () => actions.move.mutate({ from: theme.path, to: `/archive${theme.path}` });
	return (
		<section className="memoir-theme" id={memoirThemeAnchor(theme.patternId)} data-pattern={theme.patternId}>
			<header>
				<CategoryLabel category={theme.category} />
				<Menu
					label={t("memory.memoirMenu")}
					items={[
						{ id: "hide", label: t("memory.memoirHide") },
						{
							id: "correct",
							label: t("memory.memoirCorrect"),
							disabled: !me || !primaryConversation(conversations.data?.items, bot?.id),
						},
					]}
					onSelect={(id) => (id === "hide" ? hide() : correct())}
					trigger={(props) => (
						<IconButton {...props} aria-label={t("memory.memoirMenu")}>
							<MoreHorizontal aria-hidden size={20} />
						</IconButton>
					)}
				/>
			</header>
			<h2>
				<EntityText text={theme.title} />
			</h2>
			<p className="memoir-meta">
				{shortDate(theme.first)}–{shortDate(theme.last)} · {t("memory.memoirCount", { count: theme.count })}
			</p>
			<p className="memoir-story">
				<EntityText text={theme.body} />
			</p>
			<div className="memoir-changes">
				{theme.changes.map((c) => (
					<MemoirQuote key={c.sourceRef} change={c} onEntry={onEntry} />
				))}
			</div>
			<fieldset className="memoir-date-axis">
				<legend className="sr-only">{t("memory.memoirDates")}</legend>
				<div className="memoir-date-track">
					{theme.occurrences.map((o, i) => (
						<button
							type="button"
							key={o.entry}
							className="memoir-date-point"
							style={{
								left: `${Math.max(0, Math.min(100, ((Date.parse(o.date) - start) / Math.max(1, end - start)) * 100))}%`,
							}}
							aria-label={`${shortDate(o.date)} · ${t("memory.memoirOccurrence", { n: i + 1, count: theme.count })}`}
							onClick={() => onEntry(o.entry)}
						>
							<span aria-hidden />
						</button>
					))}
				</div>
				<div className="memoir-axis-labels">
					<span>9{t("memory.memoirMonth")}</span>
					<span>10{t("memory.memoirMonth")}</span>
					<span>11{t("memory.memoirMonth")}</span>
				</div>
			</fieldset>
			{theme.photos.length ? (
				<div className="memoir-grid">
					{theme.photos.slice(0, 3).map((p) => (
						<MemoirPhotoView key={p.attachment} photo={p} onOpen={onPhoto} />
					))}
				</div>
			) : null}
			{theme.open ? <p className="memoir-open">{t("memory.memoirOpen", { question: theme.open })}</p> : null}
			{actions.move.error ? (
				<p role="alert">
					{t("memory.memoirHideFailed")}{" "}
					<Button variant="link" onClick={() => openFile(theme.path)}>
						{t("memory.memoirOriginal")}
					</Button>
				</p>
			) : null}
		</section>
	);
}
