import { AbstractInputSuggest, App, Modal, Notice, Setting, TFile } from 'obsidian';
import { sections, uniqueSection } from '../commands/note';
import { commandsBusy, pendingCommandWrites } from './command-menu-modal';
import { availableName } from '../commands/parse';
import type MSXDTelegramPlugin from '../main';
import { MAX_FILTER_DAYS, type NoteCommand, type TaskFilters } from '../settings';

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

export class LinkSuggest extends AbstractInputSuggest<string> {
	constructor(private readonly owner: App, private readonly input: HTMLInputElement,
		private readonly selected?: (value: string) => void) {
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
		this.selected?.(value);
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
		const editing = this.plugin.settings.commands.notes.includes(note);
		let name = note.name;
		let input: HTMLInputElement;
		const command = new Setting(contentEl).setName('Command');
		command.addText((field) => {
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
		const { done, dated, days } = note.filters ?? {};
		let status = done === undefined ? 'all' : done ? 'done' : 'open';
		let date = dated === undefined ? 'all' : dated ? 'dated' : 'undated';
		let period = days === undefined ? 'all' : days === 0 ? 'today' : days === 1 ? 'tomorrow' : 'custom';
		let count = String(days ?? 2);
		new Setting(contentEl).setName('Task status')
			.setDesc('Filters only affect task lines. Other note text stays in the reply.')
			.addDropdown(field => field.addOptions({ all: 'All tasks', open: 'Incomplete', done: 'Completed' })
				.setValue(status).onChange(value => { status = value; }));
		new Setting(contentEl).setName('Due date')
			.setDesc('Uses the due date marked with 📅, for example 📅 2027-01-15.')
			.addDropdown(field => field.addOptions({ all: 'Any', dated: 'With due date', undated: 'Without due date' })
				.setValue(date).onChange(value => { date = value; }));
		const limit = new Setting(contentEl).setName('Due through')
			.setDesc('Includes overdue tasks and the selected local day. A cutoff requires a due date.');
		const custom = new Setting(contentEl).setName('Days from today')
			.addText(field => field.setValue(count).onChange(value => { count = value.trim(); }));
		custom.settingEl.hidden = period !== 'custom';
		limit.addDropdown(field => field.addOptions({
			all: 'No cutoff', today: 'Today', tomorrow: 'Tomorrow', custom: 'In N days',
		}).setValue(period).onChange(value => {
			period = value;
			custom.settingEl.hidden = period !== 'custom';
		}));
		new Setting(contentEl).addButton((button) => {
			button.setButtonText('Save').setCta().onClick(async () => {
				const { notes, topics } = this.plugin.settings.commands;
				if (editing && !notes.includes(note)) {
					new Notice('This command was removed. Reopen the list to continue.');
					return;
				}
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
				if (commandsBusy(this.plugin)) return;
				const filters: TaskFilters = {};
				if (status !== 'all') filters.done = status === 'done';
				if (date !== 'all') filters.dated = date === 'dated';
				if (period !== 'all') {
					if (filters.dated === false) {
						new Notice('Choose no cutoff for tasks without a due date.');
						return;
					}
					if (period === 'custom' && (!/^\d+$/.test(count) || Number(count) > MAX_FILTER_DAYS)) {
						new Notice('Enter a whole number of days from 0 to ' + String(MAX_FILTER_DAYS) + '.');
						return;
					}
					filters.days = period === 'today' ? 0 : period === 'tomorrow' ? 1 : Number(count);
				}
				const previous = { ...note };
				const added = !notes.includes(note);
				pendingCommandWrites.add(this.plugin);
				try {
					Object.assign(note, { name, path: file.path, headings, filters });
					if (added) notes.push(note);
					await this.plugin.saveSettings();
				} catch {
					if (added) notes.splice(notes.indexOf(note), 1);
					Object.assign(note, previous);
					new Notice('Could not save the note command. Please retry.');
					return;
				} finally {
					pendingCommandWrites.delete(this.plugin);
				}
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
