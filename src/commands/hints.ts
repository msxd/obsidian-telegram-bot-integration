import type { CommandsSettings, MenuOverrides } from '../settings';
import type { TelegramCommand } from '../telegram/api';
import { availableName, ALIAS_DAYS_AHEAD, isCommandName, topicCommands } from './parse';

export const MAX_COMMANDS = 100;
export const GROUPS = ['Standard commands', 'Topic commands', 'Note commands'] as const;

export interface MenuRow extends TelegramCommand {
	key: string;
	group: typeof GROUPS[number];
	original: string;
	visible: boolean;
}

/** Resolve name collisions before filtering visibility, just like the parser. */
export function menuRows({ topics, notes, menu }: CommandsSettings): MenuRow[] {
	const rows: MenuRow[] = [];
	const names = new Set<string>();
	function add(group: MenuRow['group'], key: string, command: string, original: string): void {
		if (names.has(command)) return;
		names.add(command);
		const saved = menu[key];
		rows.push({ group, key, command, original, description: saved?.description ?? original,
			visible: isCommandName(command) && saved?.visible !== false });
	}
	add(GROUPS[0], 'builtin:tasks', 'tasks', 'Tasks due today, or /tasks 3 for the next three days');
	for (const ahead of ALIAS_DAYS_AHEAD) {
		const name = 'tasks' + String(ahead);
		add(GROUPS[0], 'builtin:' + name, name, describeRange(ahead, ''));
	}
	add(GROUPS[0], 'builtin:topics', 'topics', 'List the topic codes /tasks understands');
	const wholeNames = new Set(topics.flatMap(topic => topicCommands(topic).slice(0, 1).map(c => c.name)));
	for (const topic of topics) {
		for (const { name, ahead } of topicCommands(topic)) {
			if (ahead !== null && wholeNames.has(name)) continue;
			add(GROUPS[1], 'topic:' + topic.id + ':' + String(ahead ?? 'base'), name, describeRange(ahead, topic.code));
		}
	}
	for (const note of notes) {
		if (availableName(note.name, topics, notes.filter(n => n !== note))) {
			add(GROUPS[2], 'note:' + note.id, note.name, 'Show saved note or section');
		}
	}
	return rows;
}

export function overrides(rows: MenuRow[], previous: MenuOverrides): MenuOverrides {
	// Temporarily disabled topics and shadowed aliases keep their preferences.
	const result = { ...previous };
	for (const row of rows) {
		const description = row.description.trim();
		delete result[row.key];
		const hidden = isCommandName(row.command) ? !row.visible : previous[row.key]?.visible === false;
		if (hidden || description !== row.original) {
			result[row.key] = {
				...(hidden ? { visible: false } : {}),
				...(description !== row.original ? { description } : {}),
			};
		}
	}
	return result;
}

export function buildCommandHints(rows: MenuRow[]): TelegramCommand[] {
	return rows.filter(row => row.visible).map(({ command, description }) =>
		({ command, description: description.trim() }));
}

export function menuProblem(rows: MenuRow[]): string {
	if (buildCommandHints(rows).length > MAX_COMMANDS) return 'Select at most 100 commands.';
	for (const row of rows) {
		if (row.visible && !isCommandName(row.command)) return 'Invalid command name: /' + row.command;
		const length = Array.from(row.description.trim()).length;
		if (!length || length > 256 || /[\r\n]/.test(row.description)) {
			return 'Enter a description of 1–256 characters on one line for /' + row.command + '.';
		}
	}
	return '';
}

function describeRange(ahead: number | null, topicCode: string): string {
	const days =
		ahead === null
			? 'Tasks due today'
			: `Tasks due today and the next ${String(ahead)} ${ahead === 1 ? 'day' : 'days'}`;
	return topicCode.length > 0 ? `${days} in ${topicCode}` : days;
}
