import { Button } from "@yonder/ui-components";
import { useLocalePreference, useMe } from "@yonder/ui-data";
import { useVisualViewport } from "@yonder/ui-shell";
import { ArrowLeft, Languages, RotateCcw } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { useTranslation } from "react-i18next";
import "./setup-frame.css";

interface SetupFrameProps {
	step: 0 | 1 | 2 | 3;
	title: string;
	action: string;
	onSubmit: () => void;
	onSkip?: (() => void) | undefined;
	onBack?: (() => void) | undefined;
	onDiscard?: (() => void) | undefined;
	busy?: boolean;
	disabled?: boolean;
	error?: string | null;
	children: ReactNode;
}

export function SetupFrame({
	step,
	title,
	action,
	onSubmit,
	onSkip,
	onBack,
	onDiscard,
	busy,
	disabled,
	error,
	children,
}: SetupFrameProps) {
	const { t } = useTranslation();
	const { locale, setLocale } = useLocalePreference();
	const hasBirthday = useMe().data?.birthday !== undefined;
	const count = hasBirthday ? 4 : 3;
	const current = step >= 2 && !hasBirthday ? step : step + 1;
	const root = useRef<HTMLElement>(null);
	useVisualViewport(root, true);
	const language = locale === "zh-CN" ? t("common.locale.en") : t("common.locale.zhCN");
	return (
		<main ref={root} data-theme="dark" className="setup-screen">
			<form
				className="setup-form"
				onSubmit={(event) => {
					event.preventDefault();
					if (!busy && !disabled) onSubmit();
				}}
			>
				<header data-tauri-drag-region className="setup-bar">
					{onBack ? (
						<button type="button" className="setup-round" disabled={busy} onClick={onBack} aria-label={t("app.back")}>
							<ArrowLeft size={21} aria-hidden="true" />
						</button>
					) : (
						<button
							type="button"
							className="setup-round"
							disabled={busy}
							title={language}
							aria-label={language}
							onClick={() => setLocale(locale === "zh-CN" ? "en" : "zh-CN")}
						>
							<Languages size={19} aria-hidden="true" />
						</button>
					)}
					<div
						role="progressbar"
						aria-label={t("setup.progress")}
						aria-valuemin={1}
						aria-valuemax={count}
						aria-valuenow={current}
					>
						{[1, 2, 3, 4].slice(0, count).map((n) => (
							<span key={n} data-current={n === current} />
						))}
					</div>
					{onSkip ? (
						<button type="button" className="setup-skip" disabled={busy} onClick={onSkip}>
							{t("setup.skip")}
						</button>
					) : onDiscard ? (
						<button
							type="button"
							className="setup-round"
							disabled={busy}
							aria-label={t("setup.discard")}
							onClick={onDiscard}
						>
							<RotateCcw size={18} aria-hidden="true" />
						</button>
					) : null}
				</header>
				<section className="setup-question" key={step}>
					<h1>{title}</h1>
					{children}
					{error ? (
						<p role="alert" className="text-caption text-[var(--color-danger)]">
							{error}
						</p>
					) : null}
				</section>
				<footer>
					<Button
						type="submit"
						variant="primary"
						size="lg"
						pill
						block
						className="setup-continue"
						disabled={disabled || busy}
						loading={!!busy}
					>
						{action}
					</Button>
				</footer>
			</form>
		</main>
	);
}
