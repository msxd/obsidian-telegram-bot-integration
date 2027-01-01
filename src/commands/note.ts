import { dayKeyAhead } from '../time';
import { NoteList, RichNote } from './note-list';
import { App, getFrontMatterInfo, TFile } from 'obsidian';
import type { NoteCommand, NoteLinkSettings } from '../settings';
import { linkToNote } from '../tasks/report';
import { formatLine, MESSAGE_LIMIT } from '../telegram/text';

interface Section {
	path: string[];
	level: number;
	start: number;
	end: number;
}

export function sections(app: App, file: TFile): Section[] {
	const result: Section[] = [];
	const stack: Section[] = [];
	for (const h of app.metadataCache.getFileCache(file)?.headings ?? []) {
		const start = h.position.start.line;
		while (stack.length && (stack[stack.length - 1]?.level ?? 0) >= h.level) {
			const closed = stack.pop();
			if (closed) closed.end = start;
		}
		const path = [...(stack[stack.length - 1]?.path ?? []), h.heading.trim()];
		const section = { path, level: h.level, start, end: Infinity };
		stack.push(section);
		result.push(section);
	}
	return result;
}

export function uniqueSection(items: Section[], names: string[]): Section | undefined {
	const matches = items.filter(({ path }) => path.length === names.length &&
		path.every((part, i) => part === names[i]));
	return matches.length === 1 ? matches[0] : undefined;
}

// A cached outline can lag behind edits. Never trust stale section boundaries.
export function matchesSource(lines: string[], first: number, items: Section[]): boolean {
	const byLine = new Map(items.map((item) => [item.start, item]));
	let fence = '';
	let count = 0;
	for (let i = first; i < lines.length; i++) {
		const line = lines[i] ?? '';
		const marker = /^ {0,3}(\x60{3,}|~{3,})/.exec(line)?.[1];
		if (fence) {
			if (marker?.startsWith(fence) && line.trim() === marker) fence = '';
			continue;
		}
		if (marker) {
			fence = marker;
			continue;
		}
		const hashes = /^ {0,3}(#{1,6})(?:\s|$)/.exec(line)?.[1];
		const underline = !hashes && line.trim() && /^ {0,3}(=+|-+)\s*$/.exec(lines[i + 1] ?? '')?.[1];
		const item = byLine.get(i);
		if (!item && !hashes && !underline) continue;
		const level = hashes?.length ?? (underline ? (underline.startsWith('=') ? 1 : 2) : 0);
		const title = hashes ? line.trim().slice(level).replace(/\s+#+\s*$/, '').trim() : line.trim();
		if (!item || item.level !== level || item.path[item.path.length - 1] !== title) return false;
		count++;
	}
	return count === items.length;
}

const unavailable = 'The configured note or section is missing or ambiguous. Check the note command.';

export async function noteReply(app: App, note: NoteCommand, links: NoteLinkSettings): Promise<string | RichNote[]> {
	const file = app.vault.getFileByPath(note.path);
	if (!file || file.path !== note.path || file.extension.toLowerCase() !== 'md') return unavailable;
	const text = await app.vault.read(file);
	const lines = text.split(/\r?\n/);
	const outline = sections(app, file);
	const bodyStart = text.slice(0, getFrontMatterInfo(text).contentStart).split('\n').length - 1;
	const items = matchesSource(lines, bodyStart, outline) ? outline : [];
	const selected = note.headings.length ? uniqueSection(items, note.headings) : undefined;
	if (note.headings.length && !selected) return unavailable;
	const first = selected?.start ?? bodyStart;
	const end = Math.min(selected?.end ?? lines.length, lines.length);
	const titles = new Map(items.map((section) => [section.start, section]));
	const rich = new NoteList(note.filters, note.filters?.days === undefined ? undefined : dayKeyAhead(note.filters.days));
	const output: string[] = [];
	let hasContent = false;
	for (let i = first; i < end; i++) {
		const line = lines[i] ?? '';
		if (/^<!-- tvb:[0-9a-f-]{36} -->$/.test(line)) continue;
		const title = titles.get(i);
		if (title) {
			const name = title.path[title.path.length - 1] ?? '';
			if (!name || !line.includes(name)) return unavailable;
			rich.heading(name);
			output.push(formatLine(name, true));
			if (/^ {0,3}(?:=+|-+)\s*$/.test(lines[i + 1] ?? '') && !/^ {0,3}#/.test(line)) i++;
			if (title !== selected) hasContent = true;
		} else {
			const rendered = rich.line(line);
			if (rendered === null) continue;
			if (line.trim()) hasContent = true;
			output.push(formatLine(rendered, false));
		}
	}
	if (!hasContent) return 'The configured note or section is empty.';
	if (links.enabled) {
		const link = linkToNote(file.path, { template: links.template, vault: app.vault.getName() });
		if (link.length <= MESSAGE_LIMIT) output.unshift(link);
	}
	return rich.finish(output.join('\n').trim(), links.enabled ? file.name : '');
}
