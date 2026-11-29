import { Avatar, IconButton, TextInput } from "@yonder/ui-components";
import { AppShell, PageFrame, type TabId, type WorkView, WorkViews } from "@yonder/ui-shell";
import { Ellipsis } from "lucide-react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../apps/web/src/index.css";
import "../../apps/web/src/native-mobile.css";

const host = new URLSearchParams(window.location.search).get("host");
const labels = { messages: "消息", tasks: "任务", memory: "记忆", contacts: "通讯录" };
const views: readonly Omit<WorkView, "scope" | "open">[] = [
	{ id: "local-browser", title: "站点导航调研", kind: "browser", status: "running" },
	{ id: "local-desktop", title: "整理附件目录", kind: "desktop", status: "waiting" },
	{ id: "remote-browser-1", title: "核对产品资料", kind: "browser", status: "running" },
	{ id: "remote-browser-2", title: "发布记录审阅", kind: "browser", status: "paused" },
	{ id: "remote-browser-3", title: "检查公开文档", kind: "browser", status: "running" },
];

function Fixture() {
	const [tab, setTab] = useState<TabId>("messages");
	const [opened, setOpened] = useState<string | null>(null);
	const items = views.map(
		(view): WorkView =>
			host === "desktop" && view.id.startsWith("local-")
				? { ...view, scope: "local", open: () => setOpened(view.id) }
				: { ...view, scope: "remote" },
	);
	return (
		<AppShell
			tab={{
				current: tab,
				onSelect: setTab,
				labels,
				ariaLabel: "主导航",
				mobileBot: {
					label: "工作 Bot",
					active: tab === "messages",
					icon: <Avatar name="工作 Bot" kind="bot" size={24} />,
					onSelect: () => setTab("messages"),
				},
			}}
			desktop={host === "desktop"}
			renderAvatar={(size) => <Avatar name="验收用户" size={size} />}
			personName="验收用户"
			meLabel="我"
			settingsLabel="设置"
			onOpenMe={() => undefined}
			meOpen={false}
			onBack={() => setTab("messages")}
			backLabel="返回"
			list={null}
			content={
				<PageFrame
					title={tab === "messages" ? "工作 Bot" : "整理产品资料"}
					action={
						<IconButton aria-label="聊天设置">
							<Ellipsis size={20} aria-hidden="true" />
						</IconButton>
					}
					afterTopBar={
						tab === "messages" ? (
							<div className="flex justify-center">
								<span data-chat-agent-avatar className="inline-flex">
									<Avatar name="工作 Bot" kind="bot" size={80} />
								</span>
							</div>
						) : undefined
					}
				>
					<p className="text-body">我正在检查站点、文档和发布记录。</p>
					{opened ? <output data-fixture-opened={opened}>已打开原有工作视图</output> : null}
				</PageFrame>
			}
			detailOpen
			composer={<TextInput aria-label="给 Bot 发消息" placeholder="给 Bot 发消息" />}
			titlebarInset={false}
			brand={<span>Yonder</span>}
			labels={{ showList: "显示列表", hideList: "隐藏列表", resizeList: "调整列表宽度" }}
			locationKey={tab}
			workViews={
				<WorkViews
					views={items}
					labels={{
						trigger: "查看运行中的工作视图",
						list: "运行中的工作视图",
						browser: "浏览器",
						desktop: "桌面",
						open: (title) => `预览${title}`,
						running: "运行中",
						waiting: "等待你",
						paused: "已暂停",
						failed: "失败",
					}}
				/>
			}
		/>
	);
}

const root = document.getElementById("root");
if (!root) throw new Error("Fixture root is missing");
createRoot(root).render(<Fixture />);
