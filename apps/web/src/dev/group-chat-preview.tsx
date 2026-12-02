import { Button } from "@yonder/ui-components";
import { useData, useSessionStore } from "@yonder/ui-data";
import { type FormEvent, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import "./group-chat-preview.css";

const PATH = "/dev/group-chat-preview";
const ACTIVE_SCENE = "yonder-group-chat-preview-scene";

type Person = { name: string; accountId: string };
type Scene = {
	id: string;
	title: string;
	topic: string;
	source: "qq" | "wechat";
	conversationId: string;
	roles: Person[];
	visitor: Person;
	bots: { name: string; brief: string; owner: number }[];
	messageCount: number;
};

export default function GroupChatPreview() {
	const [params] = useSearchParams();
	const navigate = useNavigate();
	const [catalog, setCatalog] = useState<Scene[]>();
	const [liveModel, setLiveModel] = useState<string | null>(null);
	const [sceneId, setSceneId] = useState(params.get("scene") ?? window.sessionStorage.getItem(ACTIVE_SCENE));
	const [role, setRole] = useState("0");
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState("");
	const { startSession, realtime } = useData();
	const booting = useSessionStore((state) => state.booting);
	const scene = catalog?.find(({ id }) => id === sceneId) ?? catalog?.[0];

	useEffect(() => {
		const request = new AbortController();
		fetch("/__group-preview/catalog", { signal: request.signal })
			.then(async (response) => {
				if (!response.ok) throw new Error();
				return (await response.json()) as { catalog: Scene[]; liveModel: string | null };
			})
			.then((data) => {
				setCatalog(data.catalog);
				setLiveModel(data.liveModel);
			})
			.catch(() => {
				if (!request.signal.aborted) setError("群聊目录暂时无法加载。");
			});
		return () => request.abort();
	}, []);

	async function enter(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!scene || submitting) return;
		const person = role === "visitor" ? scene.visitor : scene.roles[Number(role)];
		if (!person) return;
		setSubmitting(true);
		setError("");
		try {
			if (role === "visitor") {
				const invite = await fetch(`/__group-preview/join?scene=${encodeURIComponent(scene.id)}`, { method: "POST" });
				if (!invite.ok) throw new Error(((await invite.json()) as { message: string }).message);
			}
			const response = await fetch("/v1/dev/session", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ accountId: person.accountId }),
			});
			if (!response.ok) throw new Error("无法登入这个演练身份。");
			await startSession((await response.json()) as { accessToken: string });
			// Switching rehearsal roles stays signed in, so the session-status effect won't reconnect.
			realtime.connect();
			window.sessionStorage.setItem(ACTIVE_SCENE, scene.id);
			navigate(`/messages/${scene.conversationId}`);
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : "进入群聊失败。");
		} finally {
			setSubmitting(false);
		}
	}

	return (
		<main className="group-preview">
			<header>
				<h1>群聊演练</h1>
				<p>
					{catalog ? `${catalog.length} 个群 · ` : ""}
					{liveModel ? `DeepSeek · ${liveModel}` : "本地开发"}
				</p>
			</header>
			{catalog && scene && (
				<div className="group-preview-layout">
					<nav aria-label="演练群聊" className="group-preview-groups">
						{(["qq", "wechat"] as const).map((source) => (
							<section key={source}>
								<h2>{source === "qq" ? "QQ" : "微信"}</h2>
								{catalog
									.filter((item) => item.source === source)
									.map((item) => (
										<button
											type="button"
											key={item.id}
											aria-current={item.id === scene.id ? "true" : undefined}
											disabled={submitting}
											onClick={() => {
												setSceneId(item.id);
												setRole("0");
												setError("");
											}}
										>
											{item.title}
										</button>
									))}
							</section>
						))}
					</nav>
					<section className="group-preview-scene" aria-label="所选场景">
						<div>
							<h2>{scene.title}</h2>
							<p>{scene.topic}</p>
							<p className="group-preview-meta">
								{scene.messageCount} 条消息 · {scene.roles.length} 位成员 · {scene.bots.length} 个 Bot
							</p>
						</div>
						<ul className="group-preview-bots">
							{scene.bots.map((bot) => (
								<li key={bot.name}>
									<strong>{bot.name}</strong>
									<span>{scene.roles[bot.owner]?.name} 的 Bot</span>
									<p>{bot.brief}</p>
								</li>
							))}
						</ul>
						<form onSubmit={enter}>
							<label htmlFor="preview-role">扮演谁</label>
							<select
								id="preview-role"
								value={role}
								disabled={submitting}
								onChange={(event) => setRole(event.target.value)}
							>
								{scene.roles.map((person, index) => (
									<option key={person.accountId} value={index}>
										{person.name} · {index === 0 ? "群主" : "成员"}
									</option>
								))}
								<option value="visitor">{scene.visitor.name} · 新成员</option>
							</select>
							<Button type="submit" disabled={submitting || booting}>
								{submitting ? "正在进入…" : role === "visitor" ? "接受邀请并加入" : "进入群聊"}
							</Button>
						</form>
					</section>
				</div>
			)}
			{error && <p role="alert">{error}</p>}
		</main>
	);
}

export function GroupChatPreviewLink() {
	const location = useLocation();
	if (!location.pathname.startsWith("/messages") || !window.sessionStorage.getItem(ACTIVE_SCENE)) return null;
	return (
		<Link className="group-preview-back" to={PATH}>
			切换演练身份
		</Link>
	);
}
