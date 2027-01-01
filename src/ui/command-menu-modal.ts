import { Modal, Notice } from 'obsidian';
import { buildCommandHints, GROUPS, MAX_COMMANDS, menuProblem, menuRows, overrides } from '../commands/hints';
import { isCommandName } from '../commands/parse';
import type MSXDTelegramPlugin from '../main';
import { isWellFormedToken, redactToken, setMyCommands } from '../telegram/api';

// Shared across settings renders and modal instances, including after Escape.
export const pendingCommandWrites = new WeakSet<MSXDTelegramPlugin>();

export function commandsBusy(plugin: MSXDTelegramPlugin): boolean {
	if (!pendingCommandWrites.has(plugin)) return false;
	new Notice('Wait for the current command update to finish.');
	return true;
}

export class CommandMenuModal extends Modal {
	constructor(private readonly plugin: MSXDTelegramPlugin) {
		super(plugin.app);
	}

	onOpen(): void {
		if (commandsBusy(this.plugin)) {
			this.close();
			return;
		}
		this.setTitle('Manage commands');
		const { contentEl, plugin } = this;
		const commands = plugin.settings.commands;
		const rows = menuRows(commands);
		let snapshot = JSON.stringify(rows);
		contentEl.createEl('p', {
			text: 'The menu and descriptions are public. Hidden commands still work when typed in an allowed chat.',
			cls: 'msxd-help',
		});
		const form = contentEl.createEl('fieldset', { cls: 'msxd-menu' });
		const editor = form.createDiv({ cls: 'msxd-menu-editor' });
		const count = form.createEl('h4');
		const preview = form.createDiv({ cls: 'msxd-preview msxd-menu-preview' });
		const status = form.createDiv({ cls: 'msxd-status', attr: { role: 'status' } });
		const actions = form.createDiv({ cls: 'msxd-menu-actions' });
		const cancel = actions.createEl('button', { text: 'Cancel' });
		const save = actions.createEl('button', { text: 'Save' });
		const apply = actions.createEl('button', { text: 'Apply to Telegram', cls: 'mod-cta' });

		const refresh = () => {
			const hints = buildCommandHints(rows);
			const error = menuProblem(rows);
			count.setText('Preview · ' + String(hints.length) + ' / ' + String(MAX_COMMANDS));
			preview.empty();
			for (const entry of hints) {
				preview.createDiv({ text: '/' + entry.command + ' — ' + entry.description });
			}
			if (!hints.length) preview.setText('Applying this empty list clears the bot menu.');
			status.setText(error || 'Save keeps changes local. Apply replaces the menu in Telegram.');
			status.toggleClass('is-error', !!error);
			save.disabled = apply.disabled = !!error;
		};

		for (const group of GROUPS) {
			const entries = rows.filter(row => row.group === group);
			if (!entries.length) continue;
			editor.createEl('h4', { text: group });
			for (const row of entries) {
				const line = editor.createDiv({ cls: 'msxd-menu-row' });
				const label = line.createEl('label');
				const box = label.createEl('input', { type: 'checkbox' });
				label.createEl('code', { text: '/' + row.command });
				box.checked = row.visible;
				box.disabled = !isCommandName(row.command);
				box.onchange = () => {
					row.visible = box.checked;
					refresh();
				};
				const input = line.createEl('input', {
					type: 'text', attr: { 'aria-label': 'Description for /' + row.command },
				});
				input.value = row.description;
				input.oninput = () => {
					row.description = input.value;
					refresh();
				};
				const reset = line.createEl('button', {
					text: 'Reset', attr: { 'aria-label': 'Reset description for /' + row.command },
				});
				reset.onclick = () => {
					input.value = row.description = row.original;
					refresh();
				};
				if (box.disabled) editor.createDiv({ cls: 'msxd-status is-error', text: 'This alias exceeds 32 characters. Shorten the topic code to include it.' });
			}
		}

		const submit = async (publish: boolean) => {
			if (form.disabled || commandsBusy(plugin) || menuProblem(rows)) return;
			const token = plugin.settings.telegram.botToken;
			if (publish && !isWellFormedToken(token)) {
				status.setText('Enter a valid bot token first. You can still save locally.');
				status.toggleClass('is-error', true);
				return;
			}
			if (JSON.stringify(menuRows(commands)) !== snapshot) {
				status.setText('Commands changed. Reopen this window to refresh the list.');
				return;
			}
			const hints = buildCommandHints(rows);
			form.disabled = true;
			status.setText('Saving…');
			const previous = commands.menu;
			let saved = false;
			pendingCommandWrites.add(plugin);
			try {
				commands.menu = overrides(rows, previous);
				await plugin.saveSettings();
				saved = true;
				snapshot = JSON.stringify(menuRows(commands));
				if (publish) {
					status.setText('Updating Telegram…');
					await setMyCommands(token, hints);
				}
				new Notice(publish ? 'Telegram menu updated.' : 'Command menu saved locally.');
				this.close();
			} catch (error) {
				if (!saved) commands.menu = previous;
				const message = saved
					? 'Saved locally. Telegram update not confirmed. ' + redactToken(String(error), token)
					: 'Could not save the menu. Check vault permissions and retry.';
				status.setText(message);
				status.toggleClass('is-error', true);
				new Notice(message);
			} finally {
				pendingCommandWrites.delete(plugin);
				form.disabled = false;
			}
		};
		cancel.onclick = () => this.close();
		save.onclick = () => submit(false);
		apply.onclick = () => submit(true);
		refresh();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
