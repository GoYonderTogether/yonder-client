import { Button } from "@yonder/ui-components";
import { ConfirmDialog } from "@yonder/ui-shell";
import { Component, type ErrorInfo, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { reportNavigationFailure } from "../lib/internal-errors.ts";

function formatErrorDetail(error: unknown, componentStack?: string): string {
	const name = error instanceof Error ? error.name : "Error";
	const message = error instanceof Error ? error.message : String(error ?? "Unknown error");
	const firstFrame =
		error instanceof Error
			? error.stack
					?.split("\n")
					.map((line) => line.trim())
					.find((line) => line.startsWith("at "))
			: undefined;
	const component = componentStack
		?.split("\n")
		.map((line) => line.trim())
		.filter(Boolean)
		.slice(0, 2)
		.join(" | ");
	return [`${name}: ${message}`, firstFrame, component].filter(Boolean).join("\n").slice(0, 500);
}

/** Keeps a failed lazy view from replacing the rest of the app and its drafts. */
export class ChunkBoundary extends Component<
	{ children: ReactNode; resetKey: string },
	{ failed: boolean; detail: string }
> {
	state = { failed: false, detail: "" };
	static getDerivedStateFromError(error: unknown) {
		return { failed: true, detail: formatErrorDetail(error) };
	}
	componentDidCatch(error: unknown, info: ErrorInfo) {
		console.error("[ChunkBoundary]", error, info.componentStack);
		this.setState({ detail: formatErrorDetail(error, info.componentStack ?? undefined) });
		reportNavigationFailure();
	}
	componentDidUpdate(previous: Readonly<{ children: ReactNode; resetKey: string }>) {
		if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false, detail: "" });
	}
	render() {
		return this.state.failed ? <ChunkError detail={this.state.detail} /> : this.props.children;
	}
}

function ChunkError({ detail }: { detail: string }) {
	const { t } = useTranslation();
	const [confirming, setConfirming] = useState(false);
	const [copied, setCopied] = useState(false);
	const copyDetail = () => {
		if (!detail || !navigator.clipboard?.writeText) return;
		void navigator.clipboard.writeText(detail).then(
			() => setCopied(true),
			() => {},
		);
	};
	return (
		<div role="alert" className="flex max-w-xl flex-col items-start gap-[var(--spacing-3)] p-[var(--spacing-4)]">
			<p>{t("app.loadFailed")}</p>
			<div className="flex items-center gap-[var(--spacing-3)]">
				<Button variant="link" onClick={() => setConfirming(true)}>
					{t("app.reload")}
				</Button>
				{detail ? (
					<Button variant="secondary" size="sm" onClick={copyDetail}>
						{t(copied ? "app.copied" : "app.copy")}
					</Button>
				) : null}
			</div>
			{detail ? (
				<pre className="w-full overflow-x-auto whitespace-pre-wrap break-words rounded-[var(--radius-control)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-subtle)] p-[var(--spacing-3)] text-caption text-[var(--color-text-secondary)]">
					{detail}
				</pre>
			) : null}
			<ConfirmDialog
				open={confirming}
				title={t("app.reload")}
				body={t("app.reloadConfirm")}
				confirmLabel={t("app.reload")}
				cancelLabel={t("app.cancel")}
				closeLabel={t("app.close")}
				backLabel={t("app.back")}
				tone="primary"
				onCancel={() => setConfirming(false)}
				onConfirm={() => window.location.reload()}
			/>
		</div>
	);
}
