import { Checkpoint, Pending } from './checkpoint';
import { App, Notice, TFile } from 'obsidian';
import { CommandService } from '../commands/service';
import { saveAttachment } from '../inbox/media';
import { IncomingMessage } from '../inbox/message';
import { resolveTarget, RoutingTarget } from '../inbox/routing';
import { writeMessage } from '../inbox/writer';
import type MSXDTelegramPlugin from '../main';
import { isChatAllowed } from '../settings';
import {
	downloadFile,
	getFilePath,
	getUpdates,
	PermanentFileError,
	redactToken,
	setMessageReaction,
	TelegramApiError,
} from '../telegram/api';
import { ChatRef } from '../telegram/types';
import { parseUpdate } from '../telegram/updates';

/** How long Telegram holds the connection open waiting for something to arrive. */
const POLL_TIMEOUT_SECONDS = 30;
const ERROR_RETRY_MS = 5000;
/** A 409 means another reader holds the queue, which needs a longer breather. */
const CONFLICT_RETRY_MS = 15000;
const MAX_SEEN_CHATS = 20;

export type IntakeStatus =
	| { kind: 'stopped' }
	| { kind: 'listening' }
	| { kind: 'error'; message: string };

/**
 * Long polling loop: asks Telegram for updates, checks them against the
 * allowlist, routes them and writes them into the vault.
 *
 * `requestUrl` cannot be cancelled, so a poll already in flight cannot be
 * aborted when the plugin unloads. Instead every loop carries a generation
 * number and abandons its result if that number moved on. The request itself
 * finishes into nothing, which is also why a restart can meet a 409 from the
 * previous request and has to retry rather than give up.
 */
export class IntakeService {
	private readonly plugin: MSXDTelegramPlugin;
	private readonly commands: CommandService;
	private readonly listeners = new Set<() => void>();
	/** Chats seen while listening, newest first. Feeds the allowlist picker. */
	private readonly seenChats: ChatRef[] = [];
	private generation = 0;
	private running = false;
	private worker: Promise<void> = Promise.resolve();
	private status: IntakeStatus = { kind: 'stopped' };
	private filed = 0;
	private skipped = 0;
	private answered = 0;
	private lastPath = '';
	private pendingTimeout: number | null = null;
	private pendingResolve: (() => void) | null = null;
	/** Reactions can be refused for every message alike; warn once, not per message. */
	private reactionWarned = false;

	constructor(plugin: MSXDTelegramPlugin) {
		this.plugin = plugin;
		this.commands = new CommandService(plugin);
	}

	isRunning(): boolean {
		return this.running;
	}

	getStatus(): IntakeStatus {
		return this.status;
	}

	getFiledCount(): number {
		return this.filed;
	}

	getSkippedCount(): number {
		return this.skipped;
	}

	getAnsweredCount(): number {
		return this.answered;
	}

	getLastPath(): string {
		return this.lastPath;
	}

	getSeenChats(): readonly ChatRef[] {
		return this.seenChats;
	}

	/** Subscribes to status changes. Returns the unsubscribe function. */
	onChange(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	start(): void {
		if (this.running) return;
		this.running = true;
		this.reactionWarned = false;
		const generation = ++this.generation;
		this.setStatus({ kind: 'listening' });
		this.worker = this.worker.then(() => this.loop(generation));
	}

	stop(): void {
		if (!this.running) return;
		this.running = false;
		// Moving the generation on tells the loop its result no longer counts.
		this.generation++;
		this.releasePending();
		this.setStatus({ kind: 'stopped' });
	}

	private async loop(generation: number): Promise<void> {
		while (this.isCurrent(generation)) {
			const token = this.plugin.settings.telegram.botToken;
			if (token.length === 0) {
				this.fail('Set a bot token before receiving messages.');
				return;
			}

			try {
				const checkpoint = this.checkpoint();
				await checkpoint.retryCleanup();
				if (!this.isCurrent(generation)) return;
				const updates = await getUpdates(
					token,
					checkpoint.offset,
					POLL_TIMEOUT_SECONDS,
				);
				if (!this.isCurrent(generation)) return;
				if (token !== this.plugin.settings.telegram.botToken) continue;
				await this.consume(updates, checkpoint, generation, token);
				if (!this.isCurrent(generation)) return;
				if (this.status.kind !== 'listening') {
					this.setStatus({ kind: 'listening' });
				}
			} catch (error) {
				if (!this.isCurrent(generation)) return;
				const conflict =
					error instanceof TelegramApiError && error.status === 409;
				this.setStatus({
					kind: 'error',
					message: describeError(error, token),
				});
				await this.wait(conflict ? CONFLICT_RETRY_MS : ERROR_RETRY_MS);
			}
		}
	}

	private async consume(
		updates: unknown[],
		checkpoint = this.checkpoint(),
		generation = this.generation,
		token = this.plugin.settings.telegram.botToken,
	): Promise<void> {
		for (const raw of updates) {
			if (generation !== this.generation || token !== this.plugin.settings.telegram.botToken) return;
			const parsed = parseUpdate(raw);
			if (!parsed || !Number.isSafeInteger(parsed.updateId)) throw new Error('Missing update id');
			if (parsed.updateId < checkpoint.offset) continue;
			const pending = checkpoint.begin(parsed.updateId);
			if (pending.sending) {
				new Notice('A previous command reply may already have been sent. Send the command again if needed.');
			} else if (parsed.message !== null) {
				await this.file(parsed.message, checkpoint, pending);
			} else if (parsed.skippedWithoutText) {
				this.skipped++;
			}
			await checkpoint.confirm(pending);
			this.notify();
		}
	}

	private checkpoint(): Checkpoint {
		const { app, settings } = this.plugin;
		return new Checkpoint(app, settings.telegram.botToken, settings.intake.offset);
	}

	private async file(message: IncomingMessage, checkpoint: Checkpoint, pending: Pending): Promise<void> {
		this.rememberChat(message.chat);
		if (!isChatAllowed(this.plugin.settings, message.chat.id)) return;
		if (!pending.path && await this.commands.handle(message, () => {
			pending.sending = true;
			checkpoint.save(pending);
		})) {
			this.answered++;
			return;
		}

		const target = resolveTarget(this.plugin.settings.inbox, message);
		const vault = this.plugin.app.vault;
		if (pending.path) {
			const previous = vault.getFileByPath(pending.path);
			if (previous && (await vault.read(previous)).includes(pending.marker)) return;
		}
		pending.path = target.path;
		checkpoint.save(pending);
		const { links, warnings } = await this.saveAttachments(message, target, checkpoint, pending);
		await writeMessage(vault, target, message, {
			links, separate: target.separate, marker: pending.marker,
		});
		for (const warning of warnings) new Notice(warning, 10000);
		this.filed++;
		this.lastPath = target.path;
		await this.react(message);
	}

	private async saveAttachments(
		message: IncomingMessage,
		target: RoutingTarget,
		checkpoint: Checkpoint,
		pending: Pending,
	): Promise<{ links: string[]; warnings: string[] }> {
		const token = this.plugin.settings.telegram.botToken;
		const links: string[] = [];
		const warnings: string[] = [];
		for (const [index, attachment] of message.attachments.entries()) {
			let data: ArrayBuffer;
			try {
				const remotePath = await getFilePath(token, attachment.fileId);
				data = await downloadFile(token, remotePath);
			} catch (error) {
				if (!(error instanceof PermanentFileError)) throw error;
				const warning = 'Attachment skipped (' + attachment.kind + '). ' + error.message;
				links.push('> ' + warning);
				warnings.push(warning);
				continue;
			}
			const file = await saveAttachment(
				this.plugin.app.vault, target.mediaFolder, attachment, message, index, data,
				pending.media[index], (path) => {
					pending.media[index] = path;
					checkpoint.save(pending);
				},
			);
			links.push(embedFor(this.plugin.app, file, target.path));
		}
		return { links, warnings };
	}

	/**
	 * Marks a saved message as taken, when a reaction is configured.
	 *
	 * Failing to react is not failing to save: Telegram refuses reactions where
	 * the bot lacks the right, and that refusal repeats for every message, so it
	 * is reported once per listening session.
	 */
	private async react(message: IncomingMessage): Promise<void> {
		const emoji = this.plugin.settings.intake.reaction;
		if (emoji.length === 0) return;

		const token = this.plugin.settings.telegram.botToken;
		try {
			await setMessageReaction(
				token,
				message.chat.id,
				message.messageId,
				emoji,
			);
		} catch (error) {
			if (!this.reactionWarned) {
				this.reactionWarned = true;
				new Notice(
					`Saved the message, but could not react to it: ${describeError(error, token)}`,
				);
			}
			console.error(
				'Telegram Vault Bot: reacting to a message failed',
				redactToken(String(error), token),
			);
		}
	}

	private rememberChat(chat: ChatRef): void {
		const index = this.seenChats.findIndex((seen) => seen.id === chat.id);
		if (index >= 0) this.seenChats.splice(index, 1);
		this.seenChats.unshift(chat);
		if (this.seenChats.length > MAX_SEEN_CHATS) this.seenChats.pop();
	}

	private fail(message: string): void {
		this.running = false;
		this.generation++;
		this.setStatus({ kind: 'error', message });
	}

	private isCurrent(generation: number): boolean {
		return this.running && this.generation === generation;
	}

	private wait(ms: number): Promise<void> {
		return new Promise((resolve) => {
			this.pendingResolve = resolve;
			this.pendingTimeout = window.setTimeout(() => {
				this.releasePending();
			}, ms);
		});
	}

	/** Ends any wait in progress, so stopping does not leave the loop hanging. */
	private releasePending(): void {
		if (this.pendingTimeout !== null) {
			window.clearTimeout(this.pendingTimeout);
			this.pendingTimeout = null;
		}
		const resolve = this.pendingResolve;
		this.pendingResolve = null;
		resolve?.();
	}

	private setStatus(status: IntakeStatus): void {
		this.status = status;
		this.notify();
	}

	private notify(): void {
		for (const listener of this.listeners) {
			listener();
		}
	}
}

/** Uses the vault's own link style, then forces an embed so media shows inline. */
function embedFor(app: App, file: TFile, notePath: string): string {
	const link = app.fileManager.generateMarkdownLink(file, notePath);
	return link.startsWith('!') ? link : `!${link}`;
}

function describeError(error: unknown, token: string): string {
	if (error instanceof TelegramApiError) return error.message;
	return redactToken(`Message intake failed: ${String(error)}`, token);
}
