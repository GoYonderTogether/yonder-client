import { BRANDS } from "@yonder/protocol";
import { BrandIcon } from "@yonder/ui-components";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { createContext, useContext, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { EntityText } from "../memory-entity-link.tsx";
import { MemoryPlace, mapPosition } from "../memory-source.tsx";
import { ChatDrawer } from "./timeline-drawer.tsx";
import { KindIcon } from "./timeline-kinds.tsx";
import { quoteText, visibleTags } from "./timeline-metadata.ts";
import type { NextTarget } from "./timeline-next.tsx";
import type { TimelineEvent, TimelineStep } from "./timeline-types.ts";

/** What the page around the cards supplies: how a step's pictures are drawn, and what a message or a card opens. */
export interface TimelineHost {
	/** The pictures of a photo step, at most four, and how many there are in all. */
	photos: (step: TimelineStep) => { nodes: ReactNode[]; total: number };
	onMessage?: (step: TimelineStep) => void;
	onJump?: (id: string) => void;
	onEvent?: ((event: TimelineEvent) => void) | undefined;
	/** What an opened event shows under its title: the organized account, materials, sources and delete. */
	inline?: (event: TimelineEvent) => ReactNode;
	stories?: (event: TimelineEvent) => ReactNode;
	detail?: ((event: TimelineEvent) => ReactNode) | undefined;
	/** Whether an event is the one opened, and whether it flashes after a link jump. */
	state?: ((event: TimelineEvent) => { open: boolean; flash: boolean }) | undefined;
	/** False when an event has nothing behind it: its title is plain text, not a button. */
	openable?: ((event: TimelineEvent) => boolean) | undefined;
	/** The node this event leads to, when it is one of a chain. */
	next?: ((event: TimelineEvent) => NextTarget | null) | undefined;
}

export const HostContext = createContext<TimelineHost>({
	photos: () => ({ nodes: [], total: 0 }),
});
export const TimelineHostProvider = HostContext.Provider;

export function EventContext({ event, nested }: { event: TimelineEvent; nested?: boolean | undefined }) {
	const host = useContext(HostContext);
	const { entry, headline, summary } = event;
	const present = (label: string) => headline.includes(label) || summary?.includes(label);
	const place = (event.span || nested ? event.place : entry?.place)?.trim();
	const visible = (tag: string) =>
		!present(tag) &&
		!entry?.people.some(({ name }) => name === tag) &&
		!entry?.entities?.some(({ name }) => name === tag);
	const facts = new Set(entry ? visibleTags(entry) : []);
	if (place) facts.delete(place);
	return (
		<>
			{mapPosition(entry) || (place && visible(place)) ? (
				<span className="tl-context">
					<MemoryPlace entry={entry} place={place} />
				</span>
			) : null}
			{[...facts].map((tag) =>
				tag && visible(tag) ? (
					<span key={tag} className="tl-context">
						{tag}
					</span>
				) : null,
			)}
			{!nested ? host.stories?.(event) : null}
		</>
	);
}

/** The same affordance for a single event, an entire stay or one of its moments. */
export function EventTitle({
	event,
	nested,
	range,
	brief,
}: {
	event: TimelineEvent;
	nested?: boolean;
	range?: ReactNode;
	brief?: boolean;
}) {
	const host = useContext(HostContext);
	const { t } = useTranslation();
	const { entry, headline } = event;
	const Heading = nested ? "h4" : "h3";
	const summary = !brief && event.summary?.trim() !== headline.trim() ? event.summary : undefined;
	const context = event.span ? null : <EventContext event={event} nested={nested} />;
	const titleId = useId();
	const title = (
		<>
			{range}
			<span>
				<EntityText text={headline} entities={entry?.entities} />
			</span>
		</>
	);
	return (
		<div className="tl-event-head">
			<Heading
				className="tl-card-title"
				data-weight={entry?.weight}
				title={entry?.weight === 3 ? t("memory.timelineImportant") : undefined}
			>
				{host.onEvent && host.openable?.(event) !== false ? (
					<>
						<span id={titleId}>{title}</span>
						<button
							aria-labelledby={titleId}
							type="button"
							className="tl-card-open"
							aria-expanded={host.state?.(event).open ?? false}
							aria-controls={entry ? `memory-drawer-${entry.id}` : undefined}
							onClick={() => host.onEvent?.(event)}
						>
							<ChevronRight size={15} aria-hidden />
						</button>
					</>
				) : (
					title
				)}
			</Heading>
			{summary ? (
				<p className="tl-event-summary">
					<EntityText text={summary} entities={entry?.entities} />
					{context}
				</p>
			) : (
				context
			)}
		</div>
	);
}

export function Step({ step, anchor = true }: { step: TimelineStep; anchor?: boolean }) {
	const { t, i18n } = useTranslation();
	const host = useContext(HostContext);
	const [opened, setOpened] = useState(false);
	const messageId = useId();
	const id = anchor && step.entryId ? `memory-entry-${step.entryId}` : undefined;
	if (step.kind === "photo") {
		const { nodes } = host.photos(step);
		if (nodes.length) {
			return (
				<li className="tl-step tl-step-photo" id={id}>
					<div className={`tl-strip tl-strip-${Math.min(nodes.length, 4)}`}>{nodes}</div>
				</li>
			);
		}
	}
	if (step.from) {
		// A source draws its brand's official icon and one quoted line; without one the message keeps
		// the plain drawing it always had (04 图标登记表 展示).
		const brand = step.source?.brand;
		const brandName = brand ? BRANDS.find((item) => item.id === brand)?.name : undefined;
		const brandTitle = brand ? (i18n.language.startsWith("zh") ? brandName?.zh : brandName?.en) : undefined;
		return (
			<li
				className="tl-step tl-step-message"
				data-direction={
					step.source?.brand === "wechat"
						? step.fromOwner === true
							? "out"
							: step.fromOwner === false
								? "in"
								: "unknown"
						: undefined
				}
				id={id}
			>
				<time className="tl-time">{step.at}</time>
				<div className="tl-msg">
					<button
						aria-labelledby={messageId}
						type="button"
						className="tl-message-open"
						aria-haspopup="dialog"
						onClick={() => (host.onMessage ? host.onMessage(step) : setOpened(true))}
					/>
					{brand ? (
						<BrandIcon name={brand} size={28} {...(brandTitle ? { title: brandTitle } : {})} className="tl-msg-icon" />
					) : null}
					<div id={messageId}>
						{step.source ? <p className="tl-msg-source">{step.source.label}</p> : null}
						<p className="tl-msg-from">{step.from.name}</p>
						<p className="tl-msg-text">
							<EntityText entities={step.entry?.entities} text={step.source ? quoteText(step.text) : step.text} />
						</p>
						{step.detail ? (
							<p className="tl-msg-detail">
								<EntityText entities={step.entry?.entities} text={step.detail} />
							</p>
						) : null}
					</div>
				</div>
				{opened ? (
					<ChatDrawer
						title={step.source?.label || brandTitle || t("memory.sourceChat")}
						brand={brand}
						lines={[
							{
								id: "message",
								who: step.from.name,
								at: step.at,
								self: step.fromOwner === true,
								text: <EntityText entities={step.entry?.entities} text={step.text} />,
							},
						]}
						anchor="message"
						onClose={() => setOpened(false)}
					/>
				) : null}
			</li>
		);
	}
	return (
		<li className={`tl-step tl-step-${step.kind}`} id={id}>
			<time className="tl-time">{step.at}</time>
			<div className="tl-step-body">
				<p className="tl-step-text">
					<KindIcon kind={step.kind} />
					<EntityText entities={step.entry?.entities} text={step.text} />
				</p>
				{step.detail ? (
					<p className="tl-step-detail">
						<EntityText entities={step.entry?.entities} text={step.detail} />
					</p>
				) : null}
			</div>
		</li>
	);
}
