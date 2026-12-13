import type { ProviderList } from "@yonder/protocol";
import { checkSession, failure, type McpOutcome, type McpSession } from "./desktop-bot-mcp-shared.ts";

/** Read the model catalog and user notes through the local Bot MCP. */
export type BotMcpModelsTool = {
	name: "list_models";
	arguments: {
		includeOffline?: boolean;
		includePlatform?: boolean;
		providerId?: string;
		choiceIds?: string[];
		noteMode?: "auto" | "full" | "brief";
	};
};

/** Above this many models, `auto` previews model notes instead of returning all of them. */
const AUTO_FULL_LIMIT = 20;
const AUTO_PREVIEW = 120;
const BRIEF_PREVIEW = 100;

/** A note cut to `limit` characters, with whether anything was left out. */
function preview(note: string | null | undefined, limit: number): { note: string | null; noteTruncated?: true } {
	if (!note) return { note: note == null ? null : note };
	const characters = Array.from(note);
	if (characters.length <= limit) return { note };
	return { note: characters.slice(0, limit).join(""), noteTruncated: true };
}

export function createBotMcpModels(session: McpSession) {
	function listModels(args: BotMcpModelsTool["arguments"]): Promise<McpOutcome> {
		return session.api.providers().then((catalog: ProviderList) => {
			checkSession(session);
			const includeOffline = args.includeOffline === true;
			const includePlatform = args.includePlatform !== false;
			const wanted = new Set(args.choiceIds ?? []);
			const providers = catalog.items
				.filter((provider) => provider.scope === "user")
				.filter((provider) => !args.providerId || provider.id === args.providerId)
				// An offline device does not take down an explicitly configured cloud route.
				.filter(
					(provider) =>
						includeOffline ||
						provider.deviceStatus !== "offline" ||
						(provider.enabled &&
							provider.transports?.includes("cloud") &&
							provider.keyConfigured &&
							/^https:\/\//i.test(provider.baseUrl)),
				)
				.map((provider) => {
					const models = provider.models
						.map((model) => ({ model, choice: provider.modelChoices?.[model] }))
						.filter(({ choice }) => !wanted.size || (choice !== undefined && wanted.has(choice)));
					return { provider, models };
				})
				.filter(({ models }) => models.length > 0);
			const total = providers.reduce((count, { models }) => count + models.length, 0);
			const precise = Boolean(args.providerId) || wanted.size > 0;
			const mode =
				args.noteMode === "full" || args.noteMode === "brief"
					? args.noteMode
					: total <= AUTO_FULL_LIMIT || precise
						? "full"
						: "preview";
			const modelNote = (note: string | null | undefined) =>
				mode === "full"
					? { note: note ?? null }
					: mode === "brief"
						? preview(note, BRIEF_PREVIEW)
						: preview(note, AUTO_PREVIEW);
			return {
				result: {
					defaultChoice: catalog.defaultChoice ?? null,
					modelOrder: catalog.modelOrder ?? null,
					subtaskModelOrder: catalog.subtaskModelOrder ?? null,
					baselineChoice: catalog.baselineChoice ?? null,
					noteModeApplied: mode === "brief" ? "brief" : mode === "full" ? "full" : "auto",
					...(mode === "preview"
						? {
								hint: `Model notes are previews because ${total} models are listed. Pass providerId or choiceIds with noteMode "full" to read one in full.`,
							}
						: {}),
					providers: providers.map(({ provider, models }) => ({
						providerId: provider.id,
						name: provider.name,
						origin: provider.origin,
						transports: provider.transports ?? [provider.origin],
						protocol: provider.protocol,
						enabled: provider.enabled,
						keyConfigured: provider.keyConfigured,
						...(provider.deviceId ? { deviceId: provider.deviceId } : {}),
						...(provider.deviceName ? { deviceName: provider.deviceName } : {}),
						...(provider.deviceStatus ? { deviceStatus: provider.deviceStatus } : {}),
						// A provider's own note is short enough to read in full at any size.
						note: provider.note ?? null,
						models: models.map(({ model, choice }) => {
							const metadata = provider.metadata?.[model];
							return {
								choiceId: choice ?? null,
								modelId: model,
								displayName: metadata?.name ?? model,
								...(metadata?.contextLength ? { contextLength: metadata.contextLength } : {}),
								...(metadata?.maxOutput ? { maxOutput: metadata.maxOutput } : {}),
								...(metadata?.efforts?.length ? { efforts: metadata.efforts } : {}),
								...modelNote(metadata?.note),
							};
						}),
					})),
					platformModels: includePlatform
						? catalog.platformModels.map((model) => ({
								choiceId: model.id,
								name: model.name,
								enabled: model.enabled,
								...(model.efforts ? { efforts: model.efforts } : {}),
								...(model.multiplier === undefined ? {} : { multiplier: model.multiplier }),
							}))
						: [],
				},
			};
		});
	}

	return async (tool: BotMcpModelsTool): Promise<McpOutcome> => {
		try {
			checkSession(session);
			if (tool.name !== "list_models") return { error: "Unknown model tool." };
			return await listModels(tool.arguments);
		} catch (error) {
			return failure(session, error, "Yonder could not read the model catalog.");
		}
	};
}
