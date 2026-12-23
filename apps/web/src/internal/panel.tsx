import { AuthFrame, AuthStack, AuthTitle } from "@yonder/auth-presentation";
import { Button, Field, Logo, TextInput } from "@yonder/ui-components";
import { ChevronUp, FlaskConical, RotateCcw } from "lucide-react";
import { useRef, useState } from "react";
import type { Task } from "./session.ts";
import "./panel.css";

export function Locked({
	login,
	error,
	retry,
}: {
	login?: (password: string) => void;
	error?: string;
	retry?: () => void;
}) {
	const zh = document.documentElement.lang.startsWith("zh");
	const [busy, setBusy] = useState(false);
	return (
		<main className="internal-lock">
			<AuthFrame
				as="div"
				locale={null}
				brand={
					<>
						<Logo size={28} fit="text" />
						Yonder · {zh ? "内测" : "Internal"}
					</>
				}
			>
				<form
					onSubmit={(event) => {
						event.preventDefault();
						if (login && !busy) {
							const field = event.currentTarget.elements.namedItem("password") as HTMLInputElement;
							setBusy(true);
							login(field.value);
							field.value = "";
						}
					}}
				>
					<AuthStack as="div">
						<AuthTitle as="h1">{zh ? "管理员登录" : "Administrator sign-in"}</AuthTitle>
						{login && (
							<Field label={zh ? "管理员密码" : "Administrator password"} htmlFor="admin-password">
								<TextInput
									className="auth-control"
									name="password"
									id="admin-password"
									type="password"
									autoComplete="current-password"
									fieldSize="lg"
									required
								/>
							</Field>
						)}
						{error && <p role="alert">{error}</p>}
						{login && (
							<Button type="submit" className="auth-primary" size="lg" variant="primary" loading={busy}>
								{zh ? "进入内测" : "Open test app"}
							</Button>
						)}
						{retry && <Button onClick={retry}>{zh ? "重试" : "Retry"}</Button>}
					</AuthStack>
				</form>
			</AuthFrame>
		</main>
	);
}

const seenKey = "yonder.internal.dismissed-task";
export function Panel({ task, reset, logout }: { task: Task | undefined; reset: () => void; logout: () => void }) {
	const zh = document.documentElement.lang.startsWith("zh");
	const [open, setOpen] = useState(() => !!task && sessionStorage.getItem(seenKey) !== task.id);
	const drag = useRef<{ x: number; y: number } | null>(null);
	const [corner, setCorner] = useState({ right: false, bottom: false });
	function collapse() {
		if (task) sessionStorage.setItem(seenKey, task.id);
		setOpen(false);
	}
	return (
		<aside
			className="internal-panel"
			data-right={corner.right}
			data-bottom={corner.bottom}
			aria-label={zh ? "内测工具" : "Testing tools"}
		>
			<Button
				variant="ghost"
				size="sm"
				aria-expanded={open}
				title={zh ? "拖到其他角落" : "Drag to another corner"}
				onPointerDown={(event) => {
					event.currentTarget.setPointerCapture(event.pointerId);
					drag.current = { x: event.clientX, y: event.clientY };
				}}
				onPointerCancel={() => {
					drag.current = null;
				}}
				onPointerUp={(event) => {
					const start = drag.current;
					if (!start || Math.hypot(start.x - event.clientX, start.y - event.clientY) < 10) return;
					drag.current = null;
					setCorner({ right: event.clientX > innerWidth / 2, bottom: event.clientY > innerHeight / 2 });
				}}
				onClick={(event) => {
					if (event.detail && !drag.current) return;
					if (open) collapse();
					else setOpen(true);
				}}
			>
				<FlaskConical size={16} />
				{task ? (zh ? "测试任务" : "Test task") : zh ? "内测" : "Internal"}
				{open && <ChevronUp size={16} />}
			</Button>
			{open && (
				<>
					{task && (
						<dl aria-live="polite">
							<dt>{zh ? "背景" : "Context"}</dt>
							<dd>{task.background}</dd>
							<dt>{zh ? "操作" : "Action"}</dt>
							<dd>{task.action}</dd>
							<dt>{zh ? "预期" : "Expected"}</dt>
							<dd>{task.expected}</dd>
						</dl>
					)}
					<div className="internal-actions">
						<Button size="sm" onClick={reset}>
							<RotateCcw size={14} />
							{zh ? "重置为新用户" : "Reset as new user"}
						</Button>
						<Button size="sm" variant="ghost" onClick={logout}>
							{zh ? "退出管理" : "Sign out"}
						</Button>
					</div>
				</>
			)}
		</aside>
	);
}
