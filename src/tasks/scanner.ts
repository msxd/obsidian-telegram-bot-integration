import { App, getFrontMatterInfo, normalizePath, TFile, TFolder, Vault } from 'obsidian';
import { matchesSource, sections, uniqueSection } from '../commands/note';
import { dayKeyAhead, todayKey } from '../time';
import { parseTaskLine, TaskItem } from './task';

/** The part of the vault a command looks through. */
export type TaskScope =
	| { kind: 'vault' }
	| { kind: 'folder'; path: string }
	| { kind: 'file'; path: string; headings?: string[] };

/**
 * Inclusive range of days. Kept as `YYYY-MM-DD` strings because that form
 * compares correctly with `<` and `>`, which keeps time zones out of it.
 */
export interface DayRange {
	from: string;
	to: string;
}

/** Counted from today, so one day means today alone. */
export function createRange(days: number): DayRange {
	return { from: todayKey(), to: dayKeyAhead(days - 1) };
}

/**
 * Reads a topic's path as a place to search.
 *
 * @returns null when nothing in the vault sits at this path, or when it is a
 * file that is not a note.
 */
export function resolveScope(app: App, path: string): TaskScope | null {
	if (path.startsWith('[[')) {
		const match = /^\[\[([^[\]|]+)\]\]$/.exec(path);
		const [name, ...headings] = (match?.[1] ?? '').split('#');
		if (!name || headings.some(part => !part.trim())) return null;
		const exact = /\.md$/i.test(name) ? name : name + '.md';
		const note = app.vault.getFileByPath(exact);
		if (!note || note.path !== exact || note.extension.toLowerCase() !== 'md') return null;
		if (headings.length && !uniqueSection(sections(app, note), headings)) return null;
		return { kind: 'file', path: exact, headings };
	}
	const normalized = normalizePath(path);
	if (normalized.length === 0 || normalized === '/') return { kind: 'vault' };

	const file = app.vault.getAbstractFileByPath(normalized);
	if (file instanceof TFolder) return { kind: 'folder', path: normalized };
	if (file instanceof TFile && file.extension === 'md') {
		return { kind: 'file', path: normalized };
	}
	return null;
}

/** Open tasks due inside the range, earliest first. */
export async function collectTasks(
	app: App,
	scope: TaskScope,
	range: DayRange,
): Promise<TaskItem[] | null> {
	const tasks: TaskItem[] = [];

	for (const file of listFiles(app, scope)) {
		const names = scope.kind === 'file' ? scope.headings : undefined;
		if (!names?.length && !mayHaveTasks(app, file)) continue;

		const content = await app.vault.cachedRead(file);
		let lines = content.split(/\r?\n/);
		if (names?.length) {
			const outline = sections(app, file);
			const first = content.slice(0, getFrontMatterInfo(content).contentStart).split('\n').length - 1;
			const section = uniqueSection(outline, names);
			if (!section || !matchesSource(lines, first, outline)) return null;
			lines = lines.slice(section.start + 1, section.end);
		}
		for (const line of lines) {
			const task = parseTaskLine(line);
			if (task === null || task.done) continue;
			// A task without a due date sorts below `from` and drops out here.
			if (task.due < range.from || task.due > range.to) continue;
			tasks.push({ text: task.text, due: task.due, path: file.path });
		}
	}

	tasks.sort(compareTasks);
	return tasks;
}

function listFiles(app: App, scope: TaskScope): TFile[] {
	if (scope.kind === 'vault') return app.vault.getMarkdownFiles();

	const target = app.vault.getAbstractFileByPath(scope.path);
	if (scope.kind === 'file') {
		return target instanceof TFile ? [target] : [];
	}
	// Walking the folder beats filtering every note in the vault by its path,
	// which is the whole point of pointing a topic at a folder.
	if (!(target instanceof TFolder)) return [];

	const notes: TFile[] = [];
	Vault.recurseChildren(target, (file) => {
		if (file instanceof TFile && file.extension === 'md') notes.push(file);
	});
	return notes;
}

/**
 * Whether the note is worth reading at all.
 *
 * The metadata cache already knows which notes hold checkboxes, so a vault-wide
 * search only reads the few that do. A note Obsidian has not indexed yet has no
 * cache entry, and is read rather than missed.
 */
function mayHaveTasks(app: App, file: TFile): boolean {
	const cache = app.metadataCache.getFileCache(file);
	if (cache === null) return true;
	return cache.listItems?.some((item) => item.task !== undefined) ?? false;
}

function compareTasks(left: TaskItem, right: TaskItem): number {
	if (left.due !== right.due) return left.due < right.due ? -1 : 1;
	if (left.path !== right.path) return left.path < right.path ? -1 : 1;
	return left.text.localeCompare(right.text);
}
