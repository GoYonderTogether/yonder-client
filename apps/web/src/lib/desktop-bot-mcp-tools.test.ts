import type { Endpoints } from "@yonder/api-client";
import type { ItemDetail, ItemListResponse, ItemSummary, Provider, ProviderList } from "@yonder/protocol";
import { describe, expect, test, vi } from "vitest";
import { createBotMcpModels } from "./desktop-bot-mcp-models.ts";
import { createBotMcpTasks } from "./desktop-bot-mcp-tasks.ts";

const session = { personId: "mem_me", signal: new AbortController().signal, isSignedIn: () => true };

function provider(overrides: Partial<Provider> & { models: string[] }): Provider {
	return {
		id: "prv_one",
		scope: "user",
		name: "Local gateway",
		baseUrl: "",
		protocol: "anthropic-messages",
		keyConfigured: true,
		enabled: true,
		isDefault: false,
		origin: "device",
		...overrides,
	};
}

function catalog(items: Provider[]): ProviderList {
	return {
		items,
		platformModels: [],
		defaultChoice: null,
		modelOrder: null,
		subtaskModelOrder: ["mdl_opus"],
		baselineChoice: "mdl_official",
	};
}

describe("list_models", () => {
	test("a legacy platform response exposes no upstream name or multiplier", async () => {
		const providers = vi.fn<Endpoints["providers"]>().mockResolvedValue({
			...catalog([]),
			platformModels: [{ id: "mdl_official", name: "private-upstream", enabled: true, isDefault: true, multiplier: 4 }],
		});
		const models = createBotMcpModels({ ...session, api: { providers } as unknown as Endpoints });
		const result = await models({ name: "list_models", arguments: {} });
		expect(result).toMatchObject({ result: { platformModels: [{ choiceId: "mdl_official", name: "Yonder Auto" }] } });
		expect(JSON.stringify(result)).not.toMatch(/private-upstream|multiplier/);
	});

	test("returns provider and model notes in full for a small catalog", async () => {
		const providers = vi.fn<Endpoints["providers"]>().mockResolvedValue(
			catalog([
				provider({
					models: ["opus"],
					modelChoices: { opus: "mdl_opus" },
					note: "Daytime gateway",
					deviceStatus: "online",
					metadata: { opus: { name: "Opus", efforts: ["high", "max"], note: "Architecture work" } },
				}),
			]),
		);
		const models = createBotMcpModels({
			...session,
			api: { providers } as unknown as Endpoints,
		});
		expect(await models({ name: "list_models", arguments: {} })).toEqual({
			result: {
				defaultChoice: null,
				modelOrder: null,
				subtaskModelOrder: ["mdl_opus"],
				baselineChoice: "mdl_official",
				noteModeApplied: "full",
				providers: [
					{
						providerId: "prv_one",
						name: "Local gateway",
						origin: "device",
						transports: ["device"],
						protocol: "anthropic-messages",
						enabled: true,
						keyConfigured: true,
						deviceStatus: "online",
						note: "Daytime gateway",
						models: [
							{
								choiceId: "mdl_opus",
								modelId: "opus",
								displayName: "Opus",
								efforts: ["high", "max"],
								note: "Architecture work",
							},
						],
					},
				],
				platformModels: [],
			},
		});
	});

	test("device offline leaves only explicitly configured cloud routes in the default catalog", async () => {
		const dual = provider({
			models: ["chat"],
			deviceStatus: "offline",
			transports: ["device", "cloud"],
			baseUrl: "https://example.test/v1",
		});
		const providers = vi
			.fn<Endpoints["providers"]>()
			.mockResolvedValue(
				catalog([
					dual,
					{ ...dual, id: "prv_off", enabled: false },
					{ ...dual, id: "prv_device", transports: ["device"] },
					{ ...dual, id: "prv_unset", keyConfigured: false },
					{ ...dual, id: "prv_no_address", baseUrl: "" },
				]),
			);
		const models = createBotMcpModels({ ...session, api: { providers } as unknown as Endpoints });
		const answer = await models({ name: "list_models", arguments: {} });
		expect(answer).toMatchObject({
			result: { providers: [{ providerId: dual.id, deviceStatus: "offline", transports: ["device", "cloud"] }] },
		});
		expect(JSON.stringify(answer)).not.toContain(dual.baseUrl);
		const all = await models({ name: "list_models", arguments: { includeOffline: true } });
		expect(all).toMatchObject({
			result: {
				providers: expect.arrayContaining([expect.objectContaining({ providerId: "prv_off", enabled: false })]),
			},
		});
	});

	test("previews model notes past 20 models and drops offline devices unless asked", async () => {
		const long = "x".repeat(300);
		const online = provider({
			id: "prv_online",
			models: Array.from({ length: 21 }, (_, index) => `m${index}`),
			modelChoices: Object.fromEntries(Array.from({ length: 21 }, (_, index) => [`m${index}`, `mdl_m${index}`])),
			metadata: Object.fromEntries(Array.from({ length: 21 }, (_, index) => [`m${index}`, { note: long }])),
			note: "Read in full",
		});
		const offline = provider({
			id: "prv_offline",
			models: ["gone"],
			modelChoices: { gone: "mdl_gone" },
			deviceStatus: "offline",
		});
		const providers = vi.fn<Endpoints["providers"]>().mockResolvedValue(catalog([online, offline]));
		const models = createBotMcpModels({
			...session,
			api: { providers } as unknown as Endpoints,
		});
		const answer = await models({ name: "list_models", arguments: {} });
		if (!("result" in answer)) throw new Error("expected a result");
		const result = answer.result as {
			providers: { models: { note: string; noteTruncated?: true }[]; note: string }[];
			noteModeApplied: string;
			hint?: string;
		};
		expect(result.noteModeApplied).toBe("auto");
		expect(result.providers).toHaveLength(1);
		expect(result.providers[0]?.note).toBe("Read in full");
		expect(result.providers[0]?.models[0]?.note).toHaveLength(120);
		expect(result.providers[0]?.models[0]?.noteTruncated).toBe(true);
		expect(result.hint).toContain("noteMode");
	});

	test("a named provider returns its notes in full and never a key", async () => {
		const long = "y".repeat(300);
		const providers = vi.fn<Endpoints["providers"]>().mockResolvedValue(
			catalog([
				provider({
					id: "prv_a",
					models: Array.from({ length: 25 }, (_, index) => `a${index}`),
					modelChoices: Object.fromEntries(Array.from({ length: 25 }, (_, index) => [`a${index}`, `mdl_a${index}`])),
					metadata: { a0: { note: long } },
				}),
			]),
		);
		const models = createBotMcpModels({
			...session,
			api: { providers } as unknown as Endpoints,
		});
		const answer = await models({ name: "list_models", arguments: { providerId: "prv_a" } });
		if (!("result" in answer)) throw new Error("expected a result");
		const text = JSON.stringify(answer.result);
		expect(text).not.toContain("secret");
		expect(text).not.toContain("apiKey");
		expect(
			(answer.result as { providers: { models: { note: string }[] }[] }).providers[0]?.models[0]?.note,
		).toHaveLength(300);
	});
});

describe("task tools", () => {
	const item: ItemSummary = {
		id: "run_01M9KCCP4HEN40EWC68BNHMX9X",
		source: "subtask",
		title: "Fix the router",
		state: "running",
		botMemberId: "bot_one",
		conversationId: "cnv_one",
		startedAt: "2026-12-12T00:00:00.000Z",
		endedAt: null,
		result: null,
		failureReason: null,
		modelChoice: "mdl_opus",
		thinkingEffort: "high",
		sourceClient: "claude-code",
	};

	test("dispatch passes the request through and returns the task", async () => {
		const dispatchSubtask = vi.fn<Endpoints["dispatchSubtask"]>().mockResolvedValue({
			taskId: item.id,
			itemId: item.id,
			botId: "bot_one",
			conversationId: "cnv_one",
			title: "Fix the router",
			status: "running",
			background: true,
			modelChoice: "mdl_opus",
			thinkingEffort: "high",
			sourceClient: "claude-code",
		});
		const tasks = createBotMcpTasks({
			...session,
			api: { dispatchSubtask } as unknown as Endpoints,
		});
		const request = {
			title: "Fix the router",
			instruction: "Repair the fallback edge",
			model: "mdl_opus",
			effort: "high" as const,
			sourceClient: "claude-code",
		};
		expect(await tasks({ name: "dispatch_subtask", arguments: request })).toEqual({
			result: { ...(await dispatchSubtask.mock.results[0]?.value) },
		});
		expect(dispatchSubtask).toHaveBeenCalledExactlyOnceWith(request);
	});

	test("list_tasks carries the model a task was dispatched with", async () => {
		const items = vi
			.fn<Endpoints["items"]>()
			.mockResolvedValue({ items: [item], nextCursor: null } satisfies ItemListResponse);
		const tasks = createBotMcpTasks({ ...session, api: { items } as unknown as Endpoints });
		const answer = await tasks({
			name: "list_tasks",
			arguments: { state: "running,failed", sourceClient: "claude-code" },
		});
		expect(answer).toEqual({ result: { items: [item], nextCursor: null } });
		expect(items).toHaveBeenCalledExactlyOnceWith(undefined, {
			state: ["running", "failed"],
			sourceClient: "claude-code",
		});
	});

	test("get_task reads one item and refuses an id that is not one", async () => {
		const detail: ItemDetail = {
			...item,
			instruction: "Repair the fallback edge",
			steps: [],
			cancellable: true,
			pausable: true,
		};
		const itemCall = vi.fn<Endpoints["item"]>().mockResolvedValue(detail);
		const tasks = createBotMcpTasks({ ...session, api: { item: itemCall } as unknown as Endpoints });
		expect(await tasks({ name: "get_task", arguments: { taskId: item.id } })).toEqual({
			result: { ...detail, files: [] },
		});
		expect(await tasks({ name: "get_task", arguments: { taskId: "not-an-id" } })).toEqual({
			error: "Invalid task ID.",
		});
		expect(itemCall).toHaveBeenCalledExactlyOnceWith(item.id);
	});

	test("manage_task maps each action to its route", async () => {
		const pauseItem = vi.fn<Endpoints["pauseItem"]>().mockResolvedValue(item);
		const updateSubtask = vi.fn<Endpoints["updateSubtask"]>().mockResolvedValue(item);
		const searchSubtask = vi
			.fn<Endpoints["searchSubtask"]>()
			.mockResolvedValue({ taskId: item.id, matches: [{ seq: 1, kind: "tool:bash", excerpt: "npm test" }] });
		const tasks = createBotMcpTasks({
			...session,
			api: { pauseItem, updateSubtask, searchSubtask } as unknown as Endpoints,
		});
		// A pause is accepted now and takes effect at the next step, so the answer says so.
		expect(await tasks({ name: "manage_task", arguments: { action: "pause", taskId: item.id } })).toEqual({
			result: {
				taskId: item.id,
				item,
				note: "Pause takes effect at the task's next step; poll get_task for state=paused.",
			},
		});
		expect(
			await tasks({
				name: "manage_task",
				arguments: { action: "update", taskId: item.id, instruction: "Also fix the tests", strategy: "enqueue" },
			}),
		).toEqual({ result: { taskId: item.id, item, note: "The new requirement applies at the task's next step." } });
		expect(updateSubtask).toHaveBeenCalledExactlyOnceWith(item.id, {
			instruction: "Also fix the tests",
			strategy: "enqueue",
		});
		expect(
			await tasks({ name: "manage_task", arguments: { action: "detail", taskId: item.id, query: "npm" } }),
		).toEqual({ result: { taskId: item.id, matches: [{ seq: 1, kind: "tool:bash", excerpt: "npm test" }] } });
	});
});

test("the retired MCP note write cannot reach either the catalog or the note API", async () => {
	const api = { providers: vi.fn(), batchUpdateNotes: vi.fn() };
	const models = createBotMcpModels({ ...session, api: api as unknown as Endpoints });
	const oldTool = {
		name: "update_model_notes",
		arguments: { items: [{ targetKind: "model", id: "mdl_x", mode: "clear" }] },
	};
	// @ts-expect-error An old WebView message is not part of the current tool contract.
	expect(await models(oldTool)).toEqual({ error: "Unknown model tool." });
	expect(api.providers).not.toHaveBeenCalled();
	expect(api.batchUpdateNotes).not.toHaveBeenCalled();
});
