// Use the native installation ID, not a renewable session ID or another device's grant.
export function deviceWelcomeKey(personId: string | undefined, installationId: string | null) {
	return personId && installationId ? `device-onboarding-done:${installationId}:${personId}` : null;
}
