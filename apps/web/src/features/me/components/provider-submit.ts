import type { Provider, ProviderModelMetadata, ProviderProtocol, ProviderTransport } from "@yonder/protocol";
import { ApiError, useProviderActions, useProviderTest } from "@yonder/ui-data";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type NativeProviderBinding, normalizeAddress, type ProviderAddFailure } from "./provider-helpers.ts";
import { completeSlots, type ModelSlot, saveMetadata } from "./provider-model-slots.ts";

/**
 * A call that started before the form changed is discarded, because its
 * answer would describe a provider the form no longer shows. The version counter is that guard,
 * and every field change bumps it.
 */
export function useProviderSubmit(options: {
	provider: Provider | undefined;
	/** The cloud request address as typed. A device provider has none: it is registered instead. */
	baseUrl: string;
	deviceProtocol: ProviderProtocol;
	slots: readonly ModelSlot[];
	onAddFailure?: ProviderAddFailure | undefined;
	onDone: () => void;
	setError: (message: string | null) => void;
	setAvailable: (models: string[]) => void;
	setMetadata: (metadata: Record<string, ProviderModelMetadata>) => void;
	version: { current: number };
	nextVersion: () => number;
}) {
	const { t } = useTranslation();
	const actions = useProviderActions();
	const probe = useProviderTest();
	const setError = options.setError;
	const [fetching, setFetching] = useState(false);
	const [saving, setSaving] = useState(false);
	const writing = useRef(false);

	/** Discover needs only the address and key, not the model rows: it is how those rows are filled. */
	async function discover(target: NativeProviderBinding | null, key: string) {
		if (writing.current) return;
		writing.current = true;
		setFetching(true);
		setError(null);
		const startedAt = performance.now();
		const version = options.nextVersion();
		try {
			const result = await actions.discoverModels(
				target
					? { origin: "device", ...target, protocol: options.deviceProtocol }
					: {
							baseUrl: normalizeAddress(options.baseUrl, options.deviceProtocol),
							protocol: options.deviceProtocol,
							...(key ? { apiKey: key } : options.provider ? { providerId: options.provider.id } : {}),
						},
			);
			if (version !== options.version.current) return;
			options.setAvailable(result.models);
			options.setMetadata(result.metadata ?? {});
			if (!result.models.length) setError(t("models.fetchEmpty"));
		} catch (cause) {
			if (version === options.version.current) {
				// The server's own words: a wrong key and an unknown protocol lead to different fixes.
				setError(t("models.fetchFailed", { reason: describe(cause) }));
				options.onAddFailure?.("discover", cause, startedAt);
			}
		} finally {
			writing.current = false;
			setFetching(false);
		}
	}

	async function save(
		target: NativeProviderBinding | null,
		key: string,
		values: {
			name: string;
			note: string;

			/** The channels the owner chose; the server stores exactly these. */
			transports: ProviderTransport[];
		},
	) {
		const startedAt = performance.now();
		const version = options.nextVersion();
		const slots = completeSlots(options.slots);
		let saved = false;
		writing.current = true;
		setSaving(true);
		options.setError(null);
		try {
			await actions.save(options.provider?.id, {
				name: values.name.trim(),
				note: values.note === options.provider?.note ? values.note : values.note.trim() || null,
				// Only the models the owner left on are offered: a row switched off keeps its metadata
				// but is not sent as a model, so the server keeps the owner's switch for it.
				models: slots.filter((slot) => slot.enabled !== false).map((slot) => slot.id.trim()),
				disabledModels: slots.filter((s) => s.enabled === false).map((s) => s.id.trim()),
				metadata: saveMetadata(slots),
				transports: values.transports,
				protocol: options.deviceProtocol,
				...(target ? { origin: "device" as const, ...target } : {}),
				...(values.transports.includes("cloud")
					? { baseUrl: normalizeAddress(options.baseUrl, options.deviceProtocol), ...(key ? { apiKey: key } : {}) }
					: {}),
			});
			saved = true;
			options.onDone();
		} catch (cause) {
			setSaving(false);
			options.setError(t("models.saveFailed"));
			if (!saved && version === options.version.current) options.onAddFailure?.("save", cause, startedAt);
		} finally {
			writing.current = false;
			if (saved) setSaving(false);
		}
		return saved;
	}

	/**
	 * One short real call through one saved model. Only a saved provider can be tested: the endpoint
	 * is reached with the stored key, so an unsaved row has nothing to send yet.
	 */
	async function test(modelId: string): Promise<{ ok: boolean; message: string }> {
		if (!options.provider) return { ok: false, message: t("models.testSaveFirst") };
		function failure(status?: unknown, body?: unknown) {
			const message = [
				typeof status === "number" ? t("models.tryStatus", { status }) : "",
				typeof body === "string" ? body : "",
			]
				.filter(Boolean)
				.join(" · ");
			return { ok: false, message: message || t("models.testFailed") };
		}
		try {
			const result = await probe.mutateAsync({ id: options.provider.id, model: modelId });
			if (!result.ok) return failure(result.error?.status, result.error?.body);
			return {
				ok: true,
				message:
					result.firstTokenMs == null
						? t("models.testPassed")
						: t("models.trySucceeded", { model: result.model, ms: result.firstTokenMs }),
			};
		} catch (cause) {
			if (cause instanceof ApiError) {
				if (cause.details?.reason === "device_offline") return { ok: false, message: t("models.deviceUnavailable") };
				return failure(cause.details?.status, cause.details?.body ?? cause.details?.reason);
			}
			return failure(null, cause instanceof Error ? cause.message : undefined);
		}
	}

	return { discover, save, test, fetching, saving };
}

/** The sentence a failed call is shown with: the status and the server's message, whichever exist. */
export function describe(cause: unknown): string {
	if (cause && typeof cause === "object") {
		const error = cause as { message?: unknown; status?: unknown; details?: { reason?: unknown } | null };
		const reason = typeof error.details?.reason === "string" ? error.details.reason : "";
		const message = typeof error.message === "string" ? error.message : "";
		const status = typeof error.status === "number" ? error.status : null;
		if (reason && status) return `${status} · ${reason}`;
		if (message && status) return `${status} · ${message}`;
		if (message) return message;
		if (status) return String(status);
	}
	return cause instanceof Error ? cause.message : String(cause);
}
