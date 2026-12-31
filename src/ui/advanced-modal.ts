import { Modal, Setting } from 'obsidian';
import type MSXDTelegramPlugin from '../main';
import { isWebLink, renderNoteLink } from '../tasks/link';

/** Note the preview builds a link to, so the template shows what it makes. */
const SAMPLE_NOTE = '01. Notes/test.md';

/**
 * Settings most setups can leave alone. Each one saves as it changes, like
 * the settings tab itself.
 */
export class AdvancedModal extends Modal {
	private readonly plugin: MSXDTelegramPlugin;
	private previewEl: HTMLElement | null = null;

	constructor(plugin: MSXDTelegramPlugin) {
		super(plugin.app);
		this.plugin = plugin;
	}

	onOpen(): void {
		this.setTitle('Advanced options');
		const { contentEl } = this;
		contentEl.addClass('msxd-stacked-modal');
		const { noteLinks } = this.plugin.settings.commands;

		new Setting(contentEl)
			.setName('Link notes in task replies')
			.setDesc(
				'Replies to /tasks and topic commands group tasks by the note they came from, and name each note with a link to it instead of the topic.',
			)
			.addToggle((toggle) => {
				toggle.setValue(noteLinks.enabled).onChange((value) => {
					noteLinks.enabled = value;
					void this.plugin.saveSettings();
				});
			});

		new Setting(contentEl)
			.setName('Note link')
			.setDesc(
				createFragment((fragment) => {
					fragment.appendText('Address of a note. ');
					fragment.createEl('code', { text: '{vault}' });
					fragment.appendText(' is the vault name and ');
					fragment.createEl('code', { text: '{notePath}' });
					fragment.appendText(
						' the note’s path, both URL-encoded. Telegram only links http and https addresses; anything else is sent as the plain note name.',
					);
				}),
			)
			.addText((text) => {
				text.setPlaceholder('https://{vault}.example.com/{notePath}')
					.setValue(noteLinks.template)
					.onChange((value) => {
						noteLinks.template = value;
						void this.plugin.saveSettings();
						this.refresh();
					});
			});

		this.previewEl = contentEl.createDiv({ cls: 'msxd-status' });
		this.refresh();
	}

	onClose(): void {
		this.previewEl = null;
		this.contentEl.empty();
	}

	/** Updates only the preview line, so typing keeps its focus. */
	private refresh(): void {
		const el = this.previewEl;
		if (el === null) return;
		const { template } = this.plugin.settings.commands.noteLinks;
		if (template.trim().length === 0) {
			el.setText('No link set, so notes are named without one.');
			el.removeClass('is-error');
			return;
		}

		const url = renderNoteLink(
			{ template, vault: this.plugin.app.vault.getName() },
			SAMPLE_NOTE,
		);
		const valid = isWebLink(url);
		el.setText(
			valid
				? `${SAMPLE_NOTE} links to ${url}`
				: `${url} is not an http or https address, so notes are named without a link.`,
		);
		el.toggleClass('is-error', !valid);
	}
}
