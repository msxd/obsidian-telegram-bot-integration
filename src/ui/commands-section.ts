import { App, Modal, Notice, normalizePath, Setting, SettingGroup, TFile, TFolder } from 'obsidian';
import {
	availableName,
	hasTopicCommands,
	isCommandName,
	isReservedCommand,
	topicCommands,
} from '../commands/parse';
import type MSXDTelegramPlugin from '../main';
import { CommandMenuModal, commandsBusy, pendingCommandWrites } from './command-menu-modal';
import { LinkSuggest, NoteModal } from './note-modal';
import { createNoteCommand, createTopic, NoteCommand, TopicRef } from '../settings';
import { resolveScope } from '../tasks/scanner';
import { replaceGroups } from './section';

export function addCommandButtons(group: SettingGroup, plugin: MSXDTelegramPlugin): void {
	const entries = [
		['Commands', 'Task reports', 'Configure task commands for folders, notes or sections.'],
		['Note Commands', 'Note sharing', 'Choose which notes or sections to send and filter their tasks.'],
		['Manage commands', 'Telegram menu', 'Choose visible commands and edit their menu descriptions.'],
	] as const;
	for (const [label, name, description] of entries) {
		group.addSetting(row => {
			row.setName(name).setDesc(description).addButton(button => button.setButtonText(label).onClick(() => {
				if (commandsBusy(plugin)) return;
				if (label === 'Manage commands') new CommandMenuModal(plugin).open();
				else new CommandListModal(plugin, label).open();
			}));
		});
	}
}

class CommandListModal extends Modal {
	private parentEl: HTMLElement | null = null;
	private removing = false;
	private groupEls: Element[] = [];
	private suggestions: LinkSuggest[] = [];
	private saving = false;
	private changed = false;

	constructor(private readonly plugin: MSXDTelegramPlugin, private readonly label: 'Commands' | 'Note Commands') {
		super(plugin.app);
	}

	onOpen(): void {
		this.setTitle(this.label);
		this.parentEl = this.contentEl;
		this.contentEl.addClass('msxd-command-list');
		this.renderSection();
	}

	onClose(): void {
		this.closeSuggestions();
		this.parentEl = null;
		this.groupEls = [];
		this.contentEl.empty();
	}

	private closeSuggestions(): void {
		for (const suggest of this.suggestions) suggest.close();
		this.suggestions = [];
	}

	// Coalesce edits that arrive while a topic setting is being persisted.
	private async saveTopic(): Promise<void> {
		this.changed = true;
		if (this.saving) return;
		this.saving = true;
		pendingCommandWrites.add(this.plugin);
		try {
			while (this.changed) {
				this.changed = false;
				try {
					await this.plugin.saveSettings();
				} catch {
					if (!this.changed) new Notice('Could not save topic changes. Edit the topic to retry.');
				}
			}
		} finally {
			this.saving = false;
			pendingCommandWrites.delete(this.plugin);
		}
	}

	private renderSection(): void {
		const parent = this.parentEl;
		if (!parent) return;
		this.closeSuggestions();
		this.groupEls = replaceGroups(parent, this.groupEls, (containerEl) => {
			if (this.label === 'Commands') return this.renderTopics(containerEl);
			const { notes } = this.plugin.settings.commands;
			const group = new SettingGroup(containerEl);
			const refresh = () => this.renderSection();
			group.addSetting((row) => {
				row.setName('Share a note or section').setDesc('Update the bot menu after changing commands.')
					.addButton((b) => b.setButtonText('Add command').onClick(() => {
						new NoteModal(this.plugin, createNoteCommand(), refresh).open();
					}));
			});
			for (const note of notes) {
				group.addSetting((row) => {
					row.setName('/' + note.name).setDesc([note.path, ...note.headings].join('#'))
						.addButton((b) => b.setButtonText('Edit').onClick(() => {
							new NoteModal(this.plugin, note, refresh).open();
						}))
						.addButton((b) => b.setButtonText('Remove').onClick(() => this.remove(note)));
				});
			}
		});
		if (this.removing) this.lockGroups();
	}

	private lockGroups(): void {
		for (const group of this.groupEls) group.setAttribute('inert', '');
	}

	private renderTopics(containerEl: HTMLElement): void {
		const { topics } = this.plugin.settings.commands;
		const group = new SettingGroup(containerEl);

		group.addSetting((setting) => {
			setting
				.setName('Topics')
				.setDesc(this.describeCommands())
				.addButton((button) => {
					button
						.setButtonText('Add topic')
						.setCta()
						.onClick(() => {
							void this.add();
						});
				});
		});

		for (const topic of topics) {
			group.addSetting((setting) => {
				this.buildTopicSetting(setting, topic);
			});
		}
	}

	private describeCommands(): DocumentFragment {
		return createFragment((fragment) => {
			fragment.createDiv({
				text: 'A topic is a code word for a folder, note or section. Choose a note and type # inside the brackets for headings. Without a topic the whole vault is searched.',
			});
			fragment.createDiv({
				text: 'From an allowed chat: /tasks for what is due today, /tasks 3 for the next three days, /tasks 3 code for a topic, and /topics for the list of codes. The ready-made /tasks2, /tasks5 and /tasks7 cover today plus that many days.',
			});
			fragment.createDiv({
				text: 'A topic with commands switched on answers to its own code the same way, so /work2 is /tasks 3 work. Choose which ones to show in the command menu above.',
			});
			if (!this.plugin.settings.intake.enabled) {
				fragment.createDiv({
					cls: 'msxd-status is-error',
					text: 'Receiving is off, so no command reaches the bot.',
				});
			}
		});
	}

	/**
	 * One row: the code, the path, whether the topic gets commands of its own,
	 * and what all of that currently means. Typing only saves, never redraws:
	 * a redraw would rebuild the input and take the focus away mid-word.
	 */
	private buildTopicSetting(setting: Setting, topic: TopicRef): void {
		setting.setName(nameOf(topic));
		setting.setDesc(this.describeTopic(topic));

		setting.addText((text) => {
			text.setPlaceholder('Code')
				.setValue(topic.code)
				.onChange((value) => {
					if (!this.saving && commandsBusy(this.plugin)) return;
					topic.code = value.trim();
					setting.setName(nameOf(topic));
					setting.setDesc(this.describeTopic(topic));
					void this.saveTopic();
				});
		});
		setting.addText((text) => {
			const updatePath = (value: string) => {
				const path = value.trim();
				if (path === topic.path || (!this.saving && commandsBusy(this.plugin))) return;
				topic.path = path;
				setting.setDesc(this.describeTopic(topic));
				void this.saveTopic();
			};
			text.setPlaceholder('Folder or [[note#heading]]').setValue(topic.path).onChange(updatePath);
			this.suggestions.push(new LinkSuggest(this.plugin.app, text.inputEl, updatePath));
		});
		setting.addToggle((toggle) => {
			toggle
				.setTooltip('Commands of its own')
				.setValue(topic.commands)
				.onChange((value) => {
					if (!this.saving && commandsBusy(this.plugin)) return;
					topic.commands = value;
					setting.setDesc(this.describeTopic(topic));
					void this.saveTopic();
				});
		});
		setting.addExtraButton((button) => {
			button
				.setIcon('x')
				.setTooltip('Remove topic')
				.onClick(() => {
					void this.remove(topic);
				});
		});
	}

	private describeTopic(topic: TopicRef): DocumentFragment {
		const target = describeTarget(this.plugin.app, topic.path);
		const duplicate = this.isDuplicate(topic);

		return createFragment((fragment) => {
			fragment.createDiv({
				cls: target.ok ? 'msxd-status' : 'msxd-status is-error',
				text: target.text,
			});
			const warning = /\d$/.test(topic.code) ? 'Warning! A trailing digit can conflict with a task period and give unexpected results. You can still save this code.' : '';
			if (warning) fragment.createDiv({ cls: 'msxd-status is-error', text: warning });
			if (duplicate) {
				fragment.createDiv({
					cls: 'msxd-status is-error',
					text: 'Another topic already uses this code, and the first one wins.',
				});
			}

			const conflicts = this.plugin.settings.commands.notes.filter((note) =>
				!availableName(note.name, [topic], []));
			if (conflicts.length) {
				fragment.createDiv({
					cls: 'msxd-status is-error',
					text: 'This topic overrides note commands: ' + conflicts.map((n) => '/' + n.name).join(', '),
				});
			}

			const commands = describeCommands(
				topic,
				this.plugin.settings.commands.topics,
			);
			fragment.createDiv({
				cls: commands.ok ? 'msxd-status' : 'msxd-status is-error',
				text: commands.text,
			});
		});
	}

	/** Codes are matched ignoring case, so a case-only difference still clashes. */
	private isDuplicate(topic: TopicRef): boolean {
		const code = topic.code.toLowerCase();
		if (code.length === 0) return false;
		return this.plugin.settings.commands.topics.some(
			(other) => other.id !== topic.id && other.code.toLowerCase() === code,
		);
	}

	private async add(): Promise<void> {
		if (commandsBusy(this.plugin)) return;
		const { topics } = this.plugin.settings.commands;
		const topic = createTopic();
		this.lockGroups();
		pendingCommandWrites.add(this.plugin);
		try {
			topics.push(topic);
			await this.plugin.saveSettings();
		} catch {
			topics.splice(topics.indexOf(topic), 1);
			new Notice('Could not add the topic. Please retry.');
		} finally {
			pendingCommandWrites.delete(this.plugin);
			this.renderSection();
		}
	}

	private async remove(item: TopicRef | NoteCommand): Promise<void> {
		if (commandsBusy(this.plugin)) return;
		const { commands } = this.plugin.settings;
		const isTopic = 'code' in item;
		const list = isTopic ? commands.topics : commands.notes;
		const index = list.findIndex(entry => entry === item);
		if (index < 0) return;
		this.lockGroups();
		const removed = Object.entries(commands.menu).filter(([key]) =>
			isTopic ? key.startsWith('topic:' + item.id + ':') : key === 'note:' + item.id);
		this.removing = true;
		pendingCommandWrites.add(this.plugin);
		try {
			for (const [key] of removed) delete commands.menu[key];
			list.splice(index, 1);
			await this.plugin.saveSettings();
		} catch {
			if (isTopic) commands.topics.splice(index, 0, item);
			else commands.notes.splice(index, 0, item);
			for (const [key, value] of removed) commands.menu[key] = value;
			new Notice('Could not save the removal. The command and menu settings were restored.');
		} finally {
			pendingCommandWrites.delete(this.plugin);
			this.removing = false;
			this.renderSection();
		}
	}
}

function nameOf(topic: TopicRef): string {
	return topic.code.length > 0 ? topic.code : 'New topic';
}

/** The commands this topic answers to, or why it has none. */
function describeCommands(
	topic: TopicRef,
	topics: readonly TopicRef[],
): { ok: boolean; text: string } {
	if (!topic.commands) {
		return {
			ok: true,
			text: 'No commands of its own. Ask for it as /tasks 3 code.',
		};
	}
	if (topic.code.length === 0) {
		return { ok: true, text: 'Give it a code to get commands of its own.' };
	}
	if (isReservedCommand(topic.code)) {
		return {
			ok: false,
			text: 'This name belongs to the bot itself, so the topic gets no commands.',
		};
	}
	if (!isCommandName(topic.code)) {
		return {
			ok: false,
			text: 'A command name takes only a\u2013z, 0\u20139 and _, so this code gets none.',
		};
	}
	// A range of this topic can collide with another topic's own code, and the
	// whole name wins, so the row must not promise what it will not get.
	const taken = new Set(
		topics
			.filter((other) => other.id !== topic.id && hasTopicCommands(other))
			.map((other) => other.code.toLowerCase()),
	);
	const own: string[] = [];
	const lost: string[] = [];
	for (const { name, ahead } of topicCommands(topic)) {
		(ahead !== null && taken.has(name) ? lost : own).push(`/${name}`);
	}

	const answers = `Answers to ${own.join(', ')}.`;
	return lost.length > 0
		? {
				ok: false,
				text: `${answers} ${lost.join(', ')} belongs to another topic of that name.`,
			}
		: { ok: true, text: answers };
}

/** What the path points at right now, so a typo shows up before a command does. */
function describeTarget(
	app: App,
	path: string,
): { ok: boolean; text: string } {
	if (path.startsWith('[[')) {
		const scope = resolveScope(app, path);
		if (scope?.kind !== 'file') return { ok: false, text: 'Choose a unique note and heading from the suggestions.' };
		return { ok: true, text: scope.headings?.length ? 'Only this section and its subsections are searched.' : 'Only this note is searched.' };
	}
	if (path.length === 0) {
		return { ok: false, text: 'Name the folder or note this topic covers.' };
	}

	const target = app.vault.getAbstractFileByPath(normalizePath(path));
	if (target instanceof TFolder) {
		return { ok: true, text: 'Folder: every note inside it is searched.' };
	}
	if (target instanceof TFile) {
		return target.extension === 'md'
			? { ok: true, text: 'Note: only this file is searched.' }
			: { ok: false, text: 'Not a note, so there is nothing to search.' };
	}
	return { ok: false, text: 'Nothing in the vault sits at this path.' };
}
