import { defaultGenerativeUILibrary, toSpecCatalog } from "@assistant-ui/generative-ui/spec";
import { parseReplyUI } from "@yonder/protocol";
import { validateSpec } from "generative-frame/spec";
import { type SpecComponents, SpecRenderer } from "generative-frame/spec/react";
import { Minus, Plus, WrapText } from "lucide-react";
import { Children, type CSSProperties, createContext, type ReactNode, useContext, useMemo, useState } from "react";
import "./reply-ui.css";

const allowed = new Set(["Col", "Row", "Header", "Text", "Caption", "Fact", "Slider", "Table", "Chart"]);
const { catalog, components: baseComponents } = toSpecCatalog(
	Object.fromEntries(Object.entries(defaultGenerativeUILibrary).filter(([name]) => allowed.has(name))),
	{ imageOrigins: [] },
);

type SpecElements = Record<string, { type: string; props?: Record<string, unknown>; children?: string[] }>;

type SpecComponentProps = {
	element: { type: string; props?: Record<string, unknown>; children?: string[] };
	props: Record<string, unknown>;
	children?: ReactNode;
	setProp: (name: string, value: unknown) => void;
};

const SpecElementsContext = createContext<SpecElements>({});

function finiteNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

function stepPrecision(step: number): number {
	const text = String(step);
	const dot = text.indexOf(".");
	return dot === -1 ? 0 : text.length - dot - 1;
}

function clampToStep(value: number, min: number, max: number, step: number): number {
	const clamped = Math.min(max, Math.max(min, value));
	const decimals = stepPrecision(step);
	return decimals > 0 ? Number(clamped.toFixed(decimals)) : Math.round(clamped);
}

function YonderSlider({ props, setProp }: SpecComponentProps) {
	const label = typeof props.label === "string" ? props.label : undefined;
	const unit = typeof props.unit === "string" ? props.unit : undefined;
	const min = finiteNumber(props.min) ? props.min : 0;
	const max = finiteNumber(props.max) ? Math.max(props.max, min) : min + 100;
	const step = finiteNumber(props.step) && props.step > 0 ? props.step : 1;
	const raw = finiteNumber(props.defaultValue) ? props.defaultValue : min;
	const value = clampToStep(raw, min, max, step);
	const progress = max > min ? ((value - min) / (max - min)) * 100 : 0;

	const update = (next: number) => {
		if (!Number.isFinite(next)) return;
		const clamped = clampToStep(next, min, max, step);
		if (clamped !== value) setProp("defaultValue", clamped);
	};

	return (
		<div data-aui="slider-field">
			<div data-aui="slider-head">
				{label ? <span data-aui="slider-label">{label}</span> : null}
				<div data-aui="slider-stepper">
					<button
						type="button"
						data-aui="slider-step"
						aria-label={label ? `${label} -` : "-"}
						disabled={value <= min}
						onClick={() => update(value - step)}
					>
						<Minus size={14} strokeWidth={2.2} aria-hidden="true" />
					</button>
					<output data-aui="slider-value">
						<span>{value}</span>
						{unit ? <span data-aui="slider-unit">{unit}</span> : null}
					</output>
					<button
						type="button"
						data-aui="slider-step"
						aria-label={label ? `${label} +` : "+"}
						disabled={value >= max}
						onClick={() => update(value + step)}
					>
						<Plus size={14} strokeWidth={2.2} aria-hidden="true" />
					</button>
				</div>
			</div>
			<input
				type="range"
				data-aui="slider"
				aria-label={label}
				aria-valuetext={unit ? `${value} ${unit}` : String(value)}
				min={min}
				max={max}
				step={step}
				value={value}
				style={{ "--slider-progress": `${progress}%` } as CSSProperties}
				onInput={(event) => update(Number(event.currentTarget.value))}
				onChange={(event) => update(Number(event.currentTarget.value))}
			/>
			<div data-aui="slider-bounds" aria-hidden="true">
				<span>{min}</span>
				<span>{max}</span>
			</div>
		</div>
	);
}

function YonderCol({ element, props, children }: SpecComponentProps) {
	const elements = useContext(SpecElementsContext);
	const childIds = element.children ?? [];
	const childNodes = Children.toArray(children);
	const grouped: ReactNode[] = [];

	let index = 0;
	while (index < childNodes.length) {
		const id = childIds[index];
		if (id && elements[id]?.type === "Fact") {
			let end = index;
			while (end < childNodes.length) {
				const nextId = childIds[end];
				if (!nextId || elements[nextId]?.type !== "Fact") break;
				end += 1;
			}
			const run = childNodes.slice(index, end);
			if (run.length >= 2) {
				grouped.push(
					<div key={`facts-${id}`} data-aui="fact-grid" data-aui-count={run.length}>
						{run}
					</div>,
				);
			} else {
				grouped.push(run[0]);
			}
			index = end;
		} else {
			grouped.push(childNodes[index]);
			index += 1;
		}
	}

	const gap = finiteNumber(props.gap) ? String(props.gap) : undefined;
	return (
		<div data-aui="col" data-aui-gap={gap}>
			{grouped}
		</div>
	);
}

function YonderFact(specProps: SpecComponentProps) {
	const BaseFact = baseComponents.Fact as unknown as (props: SpecComponentProps) => ReactNode;
	const rawValue = specProps.props.value;
	const isProse = typeof rawValue === "string" && rawValue.trim().length > 10;
	if (!isProse) return BaseFact(specProps);
	return <div data-aui="fact-prose-wrap">{BaseFact(specProps)}</div>;
}

function YonderTable(specProps: SpecComponentProps) {
	const BaseTable = baseComponents.Table as unknown as (props: SpecComponentProps) => ReactNode;
	const [wrapped, setWrapped] = useState(false);
	const columns = Array.isArray(specProps.props.columns) ? specProps.props.columns : [];
	const canToggle = columns.length >= 3;
	const isEnglish = typeof document !== "undefined" && document.documentElement.lang.toLowerCase().startsWith("en");
	const wrapLabel = wrapped ? (isEnglish ? "Horizontal scroll" : "横向滚动") : isEnglish ? "Wrap to fit" : "自动换行";

	return (
		<div data-aui="table-wrap" data-aui-table-wrapped={wrapped ? "true" : undefined}>
			{canToggle ? (
				<div className="message-code-actions">
					<button
						type="button"
						className="message-code-action"
						aria-label={wrapLabel}
						aria-pressed={wrapped}
						title={wrapLabel}
						onClick={() => setWrapped((current) => !current)}
					>
						<WrapText size={16} aria-hidden="true" />
					</button>
				</div>
			) : null}
			<div data-aui="table-scroll" className="scroll-focus-x">
				{BaseTable(specProps)}
			</div>
		</div>
	);
}

const components: SpecComponents = {
	...baseComponents,
	Slider: YonderSlider as unknown as SpecComponents[string],
	Col: YonderCol as unknown as SpecComponents[string],
	Fact: YonderFact as unknown as SpecComponents[string],
	Table: YonderTable as unknown as SpecComponents[string],
};

// A failed calculation or component invalidates the answer as a whole.
function InvalidElement(): never {
	throw new Error("Invalid reply element");
}

export default function ReplyUI({ value, fallback }: { value: unknown; fallback: ReactNode }) {
	const spec = useMemo(() => {
		const reply = parseReplyUI(value);
		return reply && validateSpec(reply.spec, catalog).ok ? reply.spec : undefined;
	}, [value]);
	if (!spec) return fallback;
	return (
		<div className="reply-ui">
			<SpecElementsContext.Provider value={spec.elements}>
				<SpecRenderer spec={spec} catalog={catalog} components={components} placeholder={InvalidElement} />
			</SpecElementsContext.Provider>
		</div>
	);
}
