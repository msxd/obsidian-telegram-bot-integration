import { TFile, Vault } from 'obsidian';
import { attachmentFileName } from './file-name';
import { Attachment, IncomingMessage } from './message';
import { ensureFolder, uniquePath } from './vault-io';

/**
 * Saves one downloaded attachment into the media folder, without ever
 * overwriting a file that is already there.
 *
 * @param index position within the message, to keep several files apart
 */
export async function saveAttachment(
	vault: Vault,
	folder: string,
	attachment: Attachment,
	message: IncomingMessage,
	index: number,
	data: ArrayBuffer,
	reserved: string | undefined,
	reserve: (path: string) => void,
): Promise<TFile> {
	await ensureFolder(vault, folder);
	if (reserved) {
		const existing = vault.getFileByPath(reserved);
		if (existing) {
			const saved = new Uint8Array(await vault.readBinary(existing));
			const bytes = new Uint8Array(data);
			if (saved.length === bytes.length && saved.every((b, i) => b === bytes[i])) return existing;
		}
	}
	const name = attachmentFileName(attachment, message.messageId, index);
	const path = uniquePath(
		vault,
		folder.length > 0 ? `${folder}/${name}` : name,
	);
	reserve(path);
	return vault.createBinary(path, data);
}
