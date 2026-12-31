import { AbstractInputSuggest, App, Modal, Notice, Setting, TFile } from 'obsidian';
import { sections, uniqueSection } from '../commands/note';
import { availableName } from '../commands/parse';
import type MSXDTelegramPlugin from '../main';
import type { NoteCommand } from '../settings';

function link(path: string, headings: string[]): string {
	return '[[' + [path.includes('/') && !path.endsWith('.md.md') ? path.replace(/\.md$/, '') : path, ...headings].join('#') + ']]';
}

function findFile(app: App, query: string): TFile | undefined {
	const path = /\.md$/i.test(query) ? query : query + '.md';
	const exact = app.vault.getFileByPath(path);
	if (query.includes('/') || /\.md$/i.test(query)) return exact?.path === path ? exact : undefined;
	const matches = app.vault.getMarkdownFiles().filter((file) => file.name === path);
	return matches.length === 1 ? matches[0] : undefined;
}

class LinkSuggest extends AbstractInputSuggest<string> {
	constructor(private readonly owner: App, private readonly input: HTMLInputElement) {
		super(owner, input);
	}

	getSuggestions(query: string): string[] {
		const [name = '', ...parts] = query.replace(/^\[\[/, '').replace(/\]\]$/, '').split('#');
		if (!parts.length) {
			return this.owner.vault.getMarkdownFiles()
				.filter((f) => f.path.toLowerCase().includes(name.toLowerCase()) && !f.path.includes('#'))
				.map((f) => link(f.path, []));
		}
		const file = findFile(this.owner, name);
		if (!file) return [];
		const term = parts.pop()?.toLowerCase() ?? '';
		return sections(this.owner, file)
			.filter(({ path }) => parts.every((p, i) => path[i] === p) &&
				path.slice(parts.length).join('#').toLowerCase().includes(term) &&
				path.length > parts.length && path.every((p) => !p.includes('#')))
			.map(({ path }) => link(file.path, path));
	}

	renderSuggestion(value: string, el: HTMLElement): void {
		el.setText(value);
	}

	selectSuggestion(value: string): void {
		this.setValue(value);
		this.close();
		this.input.focus();
		this.input.setSelectionRange(value.length - 2, value.length - 2);
	}
}

export class NoteModal extends Modal {
	private suggest?: LinkSuggest;

	constructor(private readonly plugin: MSXDTelegramPlugin, private readonly note: NoteCommand,
		private readonly saved: () => void) {
		super(plugin.app);
	}

	onOpen(): void {
		this.setTitle('Note command');
		const { contentEl, note } = this;
		contentEl.addClass('msxd-stacked-modal');
		let name = note.name;
		let menu = note.menu;
		let input: HTMLInputElement;
		new Setting(contentEl).setName('Command').addText((field) => {
			field.setPlaceholder('/shoppinglist').setValue(name).onChange((value) => {
				name = value.trim().replace(/^\//, '').toLowerCase();
			});
		});
		new Setting(contentEl).setName('Note link')
			.setDesc('Type # before the closing brackets to choose a section. Without a heading the entire note is shared with allowed chats.')
			.addText((field) => {
				field.setPlaceholder('[[home/lists#shopping]]').setValue(note.path ? link(note.path, note.headings) : '');
				input = field.inputEl;
				this.suggest = new LinkSuggest(this.app, input);
			});
		new Setting(contentEl).setName('Show in the command menu').addToggle((toggle) => {
			toggle.setValue(menu).onChange((value) => { menu = value; });
		});
		new Setting(contentEl).addButton((button) => {
			button.setButtonText('Save').setCta().onClick(async () => {
				const { notes, topics } = this.plugin.settings.commands;
				if (!availableName(name, topics, notes.filter((n) => n !== note))) {
					new Notice('Choose an unused command with 1–32 letters (a–z), digits or underscores.');
					return;
				}
				const match = /^\[\[([^[\]|]+)\]\]$/.exec(input.value.trim());
				const [query = '', ...headings] = (match?.[1] ?? '').split('#');
				const file = query ? findFile(this.app, query) : undefined;
				if (!file || headings.some((part) => !part.trim()) || (headings.length && !uniqueSection(sections(this.app, file), headings))) {
					new Notice('Choose a unique note and heading from the suggestions.');
					return;
				}
				Object.assign(note, { name, menu, path: file.path, headings });
				if (!notes.includes(note)) notes.push(note);
				await this.plugin.saveSettings();
				this.close();
				this.saved();
			});
		});
	}

	onClose(): void {
		this.suggest?.close();
		this.contentEl.empty();
	}
}
