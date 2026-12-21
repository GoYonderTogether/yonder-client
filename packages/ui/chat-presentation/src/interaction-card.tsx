import { type ComponentType, type ReactNode, type Ref, useEffect, useReducer } from "react";

export type ChatHost = ComponentType<{ className?: string; children?: ReactNode; ref?: Ref<unknown> }> | "div";

export function InteractionCard({
	as: Element,
	title,
	detail,
	glyph,
	marker,
	markerAside,
	label,
	children,
	onOpen,
	className,
	...attributes
}: {
	as: ChatHost;
	title: ReactNode;
	detail?: ReactNode;
	glyph?: ReactNode;
	marker?: ReactNode;
	markerAside?: boolean;
	label?: string;
	children?: ReactNode;
	/** On Web a card with a single destination is one focusable button. No nested controls. */
	onOpen?: (() => void) | undefined;
	className?: string | undefined;
	"aria-describedby"?: string | undefined;
	"aria-haspopup"?: "dialog";
	"data-meeting-task-card"?: boolean;
	"data-connector-intake-card"?: boolean;
}) {
	const link = Element === "div" && onOpen;
	const aside = link || markerAside;
	const Part = link ? "span" : Element;
	const classes = ["interaction-card", link && "interaction-card-link", className].filter(Boolean).join(" ");
	const body = (
		<>
			{title || detail || glyph || marker ? (
				<Part className={aside ? "interaction-card-header interaction-card-header-aside" : "interaction-card-header"}>
					{glyph ? <Part className="interaction-card-glyph">{glyph}</Part> : null}
					<Part className="interaction-card-heading">
						<Part className="interaction-card-title-row">
							<Part className="interaction-card-title">{title}</Part>
							{!aside && marker ? <Part className="interaction-card-marker">{marker}</Part> : null}
						</Part>
						{detail ? <Part className="interaction-card-detail">{detail}</Part> : null}
					</Part>
					{aside && marker ? <Part className="interaction-card-marker">{marker}</Part> : null}
				</Part>
			) : null}
			{children}
		</>
	);
	if (link)
		return (
			<button type="button" className={classes} data-interaction-card aria-label={label} onClick={link} {...attributes}>
				{body}
			</button>
		);
	const accessibility =
		Element === "div" ? { role: "group", "aria-label": label } : { ariaRole: "group", ariaLabel: label };
	return (
		<Element className={classes} data-interaction-card {...accessibility} {...attributes}>
			{body}
		</Element>
	);
}

/** Legacy text replies carry their label. Server cards carry distinct, opaque action IDs. */
export type CardOption = string | { id: string; label: string };

export function cardOptions<T>(
	options: readonly CardOption[],
	images: readonly (T | undefined)[],
	selected?: string | null,
) {
	const rows = options.map((option, index) => {
		const { id, label } = typeof option === "string" ? { id: option, label: option } : option;
		return { id, label, image: images[index], chosen: id === selected };
	});
	const chosen = rows.find((row) => row.chosen);
	const pair =
		!chosen &&
		rows.length === 2 &&
		rows.every(
			({ image, label }) => !image && !/[\r\n]/u.test(label) && label.replace(/[^\p{ASCII}]/gu, "xx").length <= 18,
		);
	return {
		rows: chosen ? [chosen] : rows,
		className: pair ? "message-option-list message-option-pair" : "message-option-list",
	};
}

export function InteractionCardActions({ as: Element, children }: { as: ChatHost; children: ReactNode }) {
	return <Element className="interaction-card-actions">{children}</Element>;
}

export function useQuestionCountdown(deadlineAt: string | undefined): number | null {
	const deadline = deadlineAt ? Date.parse(deadlineAt) : NaN;
	const [, tick] = useReducer((value: number) => value + 1, 0);
	useEffect(() => {
		if (!Number.isFinite(deadline) || Date.now() >= deadline) return;
		const id = setInterval(() => {
			tick();
			if (Date.now() >= deadline) clearInterval(id);
		}, 1000);
		return () => clearInterval(id);
	}, [deadline]);
	return Number.isFinite(deadline) ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) : null;
}
