import { ApiError } from "@yonder/ui-data";

/** A failed refresh can retain data. Never render it after an access denial or removal. */
export function itemUnavailable(error: unknown) {
	return error instanceof ApiError && [401, 403, 404].includes(error.status);
}
