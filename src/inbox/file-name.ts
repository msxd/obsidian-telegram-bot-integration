import { Attachment, AttachmentKind } from './message';

/** Forbidden by the file system, or by Obsidian because they have meaning in links. */
const UNSAFE_IN_FILE_NAME = /[\\/:*?"<>|#^[\]]/g;
/** Unicode control characters, which includes the newlines a message may carry. */
const CONTROL_CHARACTERS = /\p{Cc}/gu;

/** What to call a file Telegram did not name, by the field it arrived in. */
const EXTENSIONS: Record<AttachmentKind, string> = {
	photo: 'jpg',
	video: 'mp4',
	audio: 'mp3',
	voice: 'ogg',
	video_note: 'mp4',
	animation: 'mp4',
	sticker: 'webp',
	document: 'bin',
};

/** What a file is, in the words a folder would be named after. */
export type FileType =
	| 'image'
	| 'video'
	| 'audio'
	| 'voice'
	| 'sticker'
	| 'document';

const FILE_TYPES: Record<AttachmentKind, FileType> = {
	photo: 'image',
	video: 'video',
	video_note: 'video',
	animation: 'video',
	audio: 'audio',
	voice: 'voice',
	sticker: 'sticker',
	document: 'document',
};

/** Media types a file sent as a document is sorted by instead of being called a document. */
const DOCUMENT_MEDIA: readonly FileType[] = ['image', 'video', 'audio'];

/** Strips what a file name may not hold. */
export function sanitizeForFileName(value: string): string {
	return (
		value
			.replace(CONTROL_CHARACTERS, ' ')
			.replace(UNSAFE_IN_FILE_NAME, ' ')
			.replace(/\s+/g, ' ')
			.trim()
			// Leading and trailing dots make for awkward file names on Windows.
			.replace(/^\.+|\.+$/g, '')
			.trim()
	);
}

/**
 * The name an attachment is saved under, before a clash with an existing file
 * adds a number to it.
 *
 * @param index position within the message, to keep several files apart
 */
export function attachmentFileName(
	attachment: Attachment,
	messageId: number,
	index: number,
): string {
	const given = sanitizeForFileName(attachment.fileName);
	if (given.length > 0) return given;

	// Photos and voice notes arrive unnamed, so name them after the message.
	const suffix = index > 0 ? `-${String(index + 1)}` : '';
	const id = String(messageId);
	return `${attachment.kind}-${id}${suffix}.${extensionFor(attachment)}`;
}

/** Splits `name.ext` into its parts; a name without a dot has no extension. */
export function splitExtension(fileName: string): {
	base: string;
	extension: string;
} {
	const dot = fileName.lastIndexOf('.');
	// A leading dot starts a hidden name rather than an extension.
	if (dot <= 0) return { base: fileName, extension: '' };
	return {
		base: fileName.slice(0, dot),
		extension: fileName.slice(dot + 1),
	};
}

/**
 * Sorts an attachment by what it is rather than how it was sent: a picture
 * sent as a file to keep its quality is still an image.
 */
export function fileTypeOf(attachment: Attachment): FileType {
	if (attachment.kind === 'document') {
		const media = attachment.mimeType.split('/')[0] ?? '';
		const type = DOCUMENT_MEDIA.find((candidate) => candidate === media);
		if (type !== undefined) return type;
	}
	return FILE_TYPES[attachment.kind];
}

function extensionFor(attachment: Attachment): string {
	if (attachment.kind === 'document' && attachment.mimeType.length > 0) {
		const subtype = sanitizeForFileName(
			attachment.mimeType.split('/')[1] ?? '',
		);
		if (subtype.length > 0) return subtype;
	}
	return EXTENSIONS[attachment.kind];
}
