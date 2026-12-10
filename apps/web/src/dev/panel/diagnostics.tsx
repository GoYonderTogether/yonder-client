import { CACHE_STORAGE_KEY, useData, useDataQueryClient, useHealth, useSessionStore } from "@yonder/ui-data";
import { useEffect, useState } from "react";
import { BUILD_VERSION } from "../../lib/config.ts";
import { createDevSession } from "../dev-auto-login.tsx";
import { accessTokenExpiry } from "./token-expiry.ts";

const actions = "dev-panel-actions";
const rows = "dev-panel-rows";

export function DiagnosticsSections() {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1_000);
		return () => clearInterval(timer);
	}, []);
	return (
		<>
			<SessionSection now={now} refresh={() => setNow(Date.now())} />
			<RealtimeSection refresh={() => setNow(Date.now())} />
			<CacheSection />
			<BuildSection />
		</>
	);
}

function SessionSection({ now, refresh }: { now: number; refresh: () => void }) {
	const status = useSessionStore((state) => state.status);
	const { api, client, realtime, startSession, signOutLocal, expireAccessTokenForDev } = useData();
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const expiresAt = accessTokenExpiry(client.accessToken);
	const seconds = expiresAt === null ? null : Math.max(0, Math.ceil((expiresAt - now) / 1_000));
	const expiry =
		seconds === null ? "无访问令牌" : seconds === 0 ? "已过期" : `${Math.floor(seconds / 60)}分 ${seconds % 60}秒`;

	async function signInTestAccount() {
		setPending(true);
		setError(null);
		try {
			const session = await createDevSession(client.baseUrl);
			if (!session) {
				setError("当前后端未开启本地测试免登接口（/v1/dev/*）");
				return;
			}
			await startSession(session);
			realtime.connect();
			refresh();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "测试账号免密登录失败");
		} finally {
			setPending(false);
		}
	}

	async function signOut(allDevices: boolean) {
		setPending(true);
		setError(null);
		try {
			await api.signOut(allDevices ? { allDevices: true } : {});
			await signOutLocal();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "退出登录失败");
		} finally {
			setPending(false);
		}
	}

	return (
		<details open>
			<summary>会话与免密测试账号</summary>
			<dl className={rows}>
				<dt>当前状态</dt>
				<dd>{status === "signed-in" ? "已登录" : status === "signed-out" ? "未登录" : status}</dd>
				<dt>令牌剩余</dt>
				<dd>{expiry}</dd>
			</dl>
			<div className={actions}>
				<button type="button" disabled={pending} onClick={() => void signInTestAccount()}>
					免密登录测试账号
				</button>
				<button
					type="button"
					disabled={!client.accessToken || !expireAccessTokenForDev}
					onClick={() => {
						expireAccessTokenForDev?.();
						refresh();
					}}
				>
					使访问令牌过期
				</button>
				<button type="button" disabled={status !== "signed-in" || pending} onClick={() => void signOut(false)}>
					退出登录
				</button>
				<button type="button" disabled={status !== "signed-in" || pending} onClick={() => void signOut(true)}>
					退出所有设备
				</button>
			</div>
			{error ? <p role="alert">{error}</p> : null}
		</details>
	);
}

type EventSummary = { type: string; at: string; eventId: string };

function RealtimeSection({ refresh }: { refresh: () => void }) {
	const { client, realtime } = useData();
	const session = useSessionStore((state) => state.status);
	const [events, setEvents] = useState<EventSummary[]>([]);

	useEffect(() => {
		const record = (event: Event) => {
			setEvents((previous) => [(event as CustomEvent<EventSummary>).detail, ...previous].slice(0, 8));
		};
		window.addEventListener("yonder-dev-realtime-event", record);
		return () => window.removeEventListener("yonder-dev-realtime-event", record);
	}, []);

	const canConnect =
		session === "signed-in" && !!client.accessToken && (realtime.status === "idle" || realtime.status === "stopped");
	return (
		<details>
			<summary>实时连接</summary>
			<p>
				状态：<strong>{realtime.status}</strong>
			</p>
			<div className={actions}>
				<button
					type="button"
					disabled={realtime.status === "stopped" || realtime.status === "idle"}
					onClick={() => {
						realtime.stop();
						refresh();
					}}
				>
					断开连接
				</button>
				<button
					type="button"
					disabled={!canConnect}
					onClick={() => {
						realtime.connect();
						refresh();
					}}
				>
					重新连接
				</button>
			</div>
			{events.length === 0 ? (
				<p>暂无实时事件</p>
			) : (
				<ul>
					{events.map((event) => (
						<li key={event.eventId}>
							<code>{event.type}</code> · {event.at} · <code>{event.eventId}</code>
						</li>
					))}
				</ul>
			)}
		</details>
	);
}

function CacheSection() {
	const queryClient = useDataQueryClient();
	const { storage } = useData();
	const [, setRevision] = useState(0);
	useEffect(() => {
		let disposed = false;
		let scheduled = false;
		const unsubscribe = queryClient.getQueryCache().subscribe(() => {
			if (scheduled) return;
			scheduled = true;
			queueMicrotask(() => {
				scheduled = false;
				if (!disposed) setRevision((value) => value + 1);
			});
		});
		return () => {
			disposed = true;
			unsubscribe();
		};
	}, [queryClient]);
	const queries = queryClient.getQueryCache().getAll();
	return (
		<details>
			<summary>数据缓存</summary>
			<div className={actions}>
				<button type="button" onClick={() => void queryClient.invalidateQueries()}>
					全部失效重拉
				</button>
				<button type="button" onClick={() => storage.remove(CACHE_STORAGE_KEY)}>
					清空本地持久化缓存
				</button>
			</div>
			{queries.length === 0 ? (
				<p>暂无查询缓存</p>
			) : (
				<ul>
					{queries.map((query, index) => (
						<li key={query.queryHash}>
							<div>
								<code>
									{String(query.queryKey[0])} #{index + 1}
								</code>{" "}
								· {query.state.status} · {query.state.fetchStatus}
							</div>
							<div className="dev-panel-query-meta">
								<span>
									更新时间：{query.state.dataUpdatedAt ? new Date(query.state.dataUpdatedAt).toLocaleString() : "—"}
								</span>
								<button
									type="button"
									onClick={() => void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true })}
								>
									刷新
								</button>
							</div>
						</li>
					))}
				</ul>
			)}
		</details>
	);
}

function BuildSection() {
	const { client } = useData();
	const health = useHealth();
	return (
		<details>
			<summary>构建信息</summary>
			<dl className={rows}>
				<dt>客户端版本</dt>
				<dd>{BUILD_VERSION}</dd>
				<dt>服务端版本</dt>
				<dd>{health.data?.version ?? "—"}</dd>
				<dt>运行模式</dt>
				<dd>{import.meta.env.MODE}</dd>
				<dt>接口地址</dt>
				<dd>
					<code>{client.baseUrl || globalThis.location.origin}</code>
				</dd>
			</dl>
		</details>
	);
}
