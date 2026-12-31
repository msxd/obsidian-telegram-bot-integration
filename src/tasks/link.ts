/**
 * Links from a task reply back to the note a task came from, built from a
 * template in settings such as `https://{vault}.example.com/{notePath}`.
 */

/** Where a link template sends a note, and which vault it names. */
export interface NoteLinkTemplate {
	template: string;
	vault: string;
}

const WEB_LINK = /^https?:\/\/\S+$/i;

/**
 * Fills `{vault}` and `{notePath}`. Both are encoded as one URL component, so
 * `01. Notes/test.md` becomes `01.%20Notes%2Ftest.md` and a vault name with
 * spaces cannot break the address. Anything else in braces is left as typed.
 */
export function renderNoteLink(link: NoteLinkTemplate, notePath: string): string {
	return link.template
		.trim()
		.replace(/\{vault\}/g, encodeURIComponent(link.vault))
		.replace(/\{notePath\}/g, encodeURIComponent(notePath));
}

/**
 * Whether Telegram will take this as a link. It only turns http and https
 * addresses into links, so anything else is sent as a plain note name.
 */
export function isWebLink(url: string): boolean {
	return WEB_LINK.test(url);
}
