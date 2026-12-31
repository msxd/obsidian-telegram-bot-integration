import { escapeAttribute, escapeHtml } from '../telegram/text';
import { daysBetween, formatDayKey, todayKey } from '../time';
import { isWebLink, NoteLinkTemplate, renderNoteLink } from './link';
import { DayRange } from './scanner';
import { TaskItem } from './task';

/** Marks a day in the reply. Written as an escape so the file stays ASCII. */
const DAY_MARK = '\u{1F4C5}';

/** Shown for a line that carries a due date but no words of its own. */
const UNTITLED = 'Untitled task';

/**
 * Longest task text a reply repeats. Keeps one runaway line from eating a whole
 * message, and keeps every line well inside what Telegram accepts.
 */
const MAX_TASK_LENGTH = 300;

export interface TasksReport {
	tasks: readonly TaskItem[];
	range: DayRange;
	/** Days asked for, which is what an empty answer has to explain. */
	days: number;
	/** Topic the search was limited to, empty when it covered the vault. */
	topicCode: string;
	/**
	 * When set, tasks are grouped by the note they came from and each note is
	 * headed by a link to it, in place of the topic header.
	 */
	noteLink: NoteLinkTemplate | null;
}

/** The reply to `/tasks`, as HTML for Telegram's parse mode. */
export function formatTasksReply(report: TasksReport): string {
	const header =
		report.topicCode.length > 0
			? `Tasks in <b>${escapeHtml(report.topicCode)}</b>`
			: '';

	if (report.tasks.length === 0) {
		const nothing = describeEmpty(report.days);
		return header.length > 0 ? `${header}\n\n${nothing}` : nothing;
	}

	if (report.noteLink !== null) {
		return formatByNote(report.tasks, report.noteLink);
	}

	const lines: string[] = [];
	if (header.length > 0) lines.push(header, '');
	pushDays(lines, report.tasks);
	return lines.join('\n').trimEnd();
}

/**
 * One block per note, headed by a link to it. Tasks arrive sorted by day, so
 * the notes come in the order of their nearest task.
 */
function formatByNote(
	tasks: readonly TaskItem[],
	noteLink: NoteLinkTemplate,
): string {
	const lines: string[] = [];
	for (const [path, group] of groupBy(tasks, (task) => task.path)) {
		lines.push(linkToNote(path, noteLink));
		pushDays(lines, group);
	}
	return lines.join('\n').trimEnd();
}

function pushDays(lines: string[], tasks: readonly TaskItem[]): void {
	for (const [day, group] of groupBy(tasks, (task) => task.due)) {
		lines.push(`<b>${DAY_MARK} ${describeDay(day)}</b>`);
		for (const task of group) {
			lines.push(`· ${escapeHtml(shorten(task.text))}`);
		}
		lines.push('');
	}
}

/** The note's file name, linked when the template gives a web address. */
export function linkToNote(path: string, noteLink: NoteLinkTemplate): string {
	const name = escapeHtml(path.split('/').pop() ?? path);
	const url = renderNoteLink(noteLink, path);
	return isWebLink(url)
		? `<a href="${escapeAttribute(url)}">${name}</a>`
		: `<b>${name}</b>`;
}

/** Groups in the order their first task appears, keeping the tasks' order within. */
function groupBy(
	tasks: readonly TaskItem[],
	key: (task: TaskItem) => string,
): Map<string, TaskItem[]> {
	const groups = new Map<string, TaskItem[]>();
	for (const task of tasks) {
		const group = groups.get(key(task));
		if (group === undefined) {
			groups.set(key(task), [task]);
		} else {
			group.push(task);
		}
	}
	return groups;
}

function describeDay(day: string): string {
	const distance = daysBetween(todayKey(), day);
	const short = formatDayKey(day, 'DD MMM');

	if (distance === 0) return `Today, ${short}`;
	if (distance === 1) return `Tomorrow, ${short}`;
	return formatDayKey(day, 'ddd, DD MMM');
}

function describeEmpty(days: number): string {
	return days === 1
		? 'Nothing due today.'
		: `Nothing due in the next ${String(days)} days.`;
}

function shorten(text: string): string {
	const trimmed = text.length > 0 ? text : UNTITLED;
	return trimmed.length > MAX_TASK_LENGTH
		? `${trimmed.slice(0, MAX_TASK_LENGTH).trimEnd()}…`
		: trimmed;
}
