import { Switch } from "@yonder/ui-components";
import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import type { Demo, Detail } from "./landing-sources.tsx";

export default function Modal({ value, open, t, access, setAccess, added, add }: Demo & { value: Detail }) {
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		dialog.current?.showModal();
	}, []);
	return (
		<dialog
			ref={dialog}
			onClose={() => open(null)}
			onPointerDown={(e) => {
				if (e.target === dialog.current) open(null);
			}}
			aria-label={t("示例详情", "Demo details")}
		>
			<div className="modal">
				<button type="button" className="close" onClick={() => open(null)} aria-label={t("关闭", "Close")}>
					<X size={19} />
				</button>
				{value === "settings" ? (
					<>
						<h3>{t("演示设置", "Demo settings")}</h3>
						<label htmlFor="sample-calendar">
							{t("接入示例日历", "Connect sample calendar")}
							<Switch id="sample-calendar" checked={access} onChange={(e) => setAccess(e.target.checked)} />
						</label>
						<p>
							{t(
								"本页全部内容均为虚构示例。不会读取你的聊天、相册或日历。",
								"All examples are fictional. This demo does not read your messages, photos or calendar.",
							)}
						</p>
					</>
				) : (
					<>
						<h3>{t("和妈妈的海边一日游", "A day by the sea with Mum")}</h3>
						<p>
							{access ? t("6 月 13 日 · 周日", "Sunday, June 13") : t("日期待定", "Date to be decided")}
							<br />
							{t("08:20　坐渡轮去小镇", "08:20　Ferry into town")}
							<br />
							{t("09:30　码头的开心果冰淇淋", "09:30　Pistachio gelato on the pier")}
							<br />
							{t("12:30　街角的意面小店", "12:30　Pasta at the corner café")}
						</p>
						<button
							type="button"
							className="pill"
							onClick={() => {
								add(!added);
								open(null);
							}}
						>
							{added ? t("移出计划", "Remove plan") : t("加入计划", "Save plan")}
						</button>
					</>
				)}
			</div>
		</dialog>
	);
}
