type Dict = Record<string, unknown>;

/** A closed subset of assistant-ui Spec. Only numeric local state can change. */
export interface ReplyUI {
	version: 1;
	spec: {
		root: string;
		elements: Record<string, { type: string; props?: Dict; children?: string[] }>;
		state?: Record<string, number>;
	};
}

function record(value: unknown): value is Dict {
	if (!value || typeof value !== "object") return false;
	const proto = Object.getPrototypeOf(value);
	return proto === null || proto === Object.prototype;
}

function fields(value: unknown, ...keys: string[]): value is Dict {
	return record(value) && Object.keys(value).every((key) => keys.includes(key));
}

function id(value: unknown): value is string {
	return (
		typeof value === "string" &&
		/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(value) &&
		value !== "prototype" &&
		!(value in Object.prototype)
	);
}

function label(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.length <= 160 &&
		!!value.trim() &&
		!/(?:<[^>]*>|:\/\/|(?:javascript|data|mailto):|\]\()/i.test(value)
	);
}

function numeric(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

function list(value: unknown, max: number): value is unknown[] {
	return Array.isArray(value) && value.length > 0 && value.length <= max && Object.keys(value).length === value.length;
}

function path(value: unknown, state: Dict): value is string {
	return typeof value === "string" && value.startsWith("/") && Object.hasOwn(state, value.slice(1));
}

function display(value: unknown, state: Dict): boolean {
	if (numeric(value) || label(value)) return true;
	if (fields(value, "$state")) return path(value.$state, state);
	if (!fields(value, "$calc")) return false;
	const expr = value.$calc;
	if (typeof expr !== "string" || expr.length > 120) return false;
	// Restrict names and references here. The renderer owns expression parsing and evaluation.
	const math = expr.replace(/\$\{(\/[^}]+)\}/g, (_, ref) => (path(ref, state) ? "0" : "?")).replace(/\bround\(/g, "(");
	return /\d/.test(math) && /^[\d.+*/%(), -]+$/.test(math);
}

function leaf(type: unknown, p: unknown, state: Dict): boolean {
	switch (type) {
		case "Header":
			return fields(p, "text") && label(p.text);
		case "Caption":
		case "Text":
			return fields(p, "value") && display(p.value, state);
		case "Fact":
			return fields(p, "label", "value") && label(p.label) && display(p.value, state);
		case "Slider": {
			if (
				!fields(p, "min", "max", "step", "defaultValue", "label", "unit") ||
				!label(p.label) ||
				(p.unit !== undefined && !label(p.unit)) ||
				!numeric(p.min) ||
				!numeric(p.max) ||
				!fields(p.defaultValue, "$bindState") ||
				!path(p.defaultValue.$bindState, state)
			)
				return false;
			const initial = state[p.defaultValue.$bindState.slice(1)];
			const step = p.step === undefined ? 1 : p.step;
			const steps = numeric(step) && step > 0 ? (p.max - p.min) / step : 0;
			return numeric(initial) && initial >= p.min && initial <= p.max && steps >= 1 && steps <= 10000;
		}
		case "Table": {
			if (!fields(p, "columns", "rows", "sortable") || (p.sortable !== undefined && typeof p.sortable !== "boolean"))
				return false;
			const { columns, rows } = p;
			return (
				list(columns, 4) &&
				columns.every(
					(c) =>
						fields(c, "label", "align") &&
						label(c.label) &&
						(c.align === undefined || c.align === "start" || c.align === "end"),
				) &&
				list(rows, 12) &&
				rows.every(
					(row) =>
						list(row, 4) &&
						row.length === columns.length &&
						row.every((cell) => typeof cell === "boolean" || display(cell, state)),
				)
			);
		}
		case "Chart":
			return (
				fields(p, "variant", "data", "showAxis") &&
				typeof p.variant === "string" &&
				["bar", "line", "area", "sparkline"].includes(p.variant) &&
				(p.showAxis === undefined || typeof p.showAxis === "boolean") &&
				list(p.data, 48) &&
				p.data.every(
					(point) =>
						fields(point, "label", "value") &&
						(point.label === undefined || label(point.label)) &&
						numeric(point.value),
				)
			);
		default:
			return false;
	}
}

/** Validate the entire JSON tree, including unreferenced nodes. Invalid UI falls back to message text. */
export function parseReplyUI(value: unknown): ReplyUI | undefined {
	if (!fields(value, "version", "spec") || value.version !== 1 || !fields(value.spec, "root", "elements", "state"))
		return;
	const { root, elements, state = {} } = value.spec;
	if (
		!record(elements) ||
		!record(state) ||
		Object.keys(state).length > 6 ||
		!Object.entries(state).every(([key, v]) => id(key) && numeric(v))
	)
		return;
	const count = Object.keys(elements).length;
	if (count > 16) return;
	const seen = new Set<string>();
	const visit = (key: unknown, depth: number): boolean => {
		if (depth > 4 || !id(key) || seen.has(key)) return false;
		seen.add(key);
		const node = elements[key];
		if (!fields(node, "type", "props", "children")) return false;
		const { type, props = {}, children } = node;
		if (type !== "Col" && type !== "Row") {
			return (children === undefined || (Array.isArray(children) && !children.length)) && leaf(type, props, state);
		}
		return (
			fields(props, "gap") &&
			(props.gap === undefined || (numeric(props.gap) && props.gap >= 0 && props.gap <= 8)) &&
			list(children, 15) &&
			children.every((child) => visit(child, depth + 1))
		);
	};
	if (!visit(root, 1) || seen.size !== count || JSON.stringify(value).length > 8192) return;
	return value as unknown as ReplyUI;
}
