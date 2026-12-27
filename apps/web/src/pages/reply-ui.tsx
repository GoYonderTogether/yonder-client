import { defaultGenerativeUILibrary, toSpecCatalog } from "@assistant-ui/generative-ui/spec";
import { parseReplyUI } from "@yonder/protocol";
import { validateSpec } from "generative-frame/spec";
import { SpecRenderer } from "generative-frame/spec/react";
import { type ReactNode, useMemo } from "react";
import "./reply-ui.css";

const allowed = new Set(["Col", "Row", "Header", "Text", "Caption", "Fact", "Slider", "Table", "Chart"]);
const { catalog, components } = toSpecCatalog(
	Object.fromEntries(Object.entries(defaultGenerativeUILibrary).filter(([name]) => allowed.has(name))),
	{ imageOrigins: [] },
);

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
			<SpecRenderer spec={spec} catalog={catalog} components={components} placeholder={InvalidElement} />
		</div>
	);
}
