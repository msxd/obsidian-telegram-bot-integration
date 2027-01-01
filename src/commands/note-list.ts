import type { TaskFilters } from '../settings';
import { parseTaskLine } from '../tasks/task';
import { escapeHtml, formatLine } from '../telegram/text';

interface Row {
	text: string;
	depth: number;
	bold?: boolean;
	checked?: boolean;
}

export interface RichNote {
	html: string;
	fallback: string;
}

const MAX_TEXT = 4000;
const MAX_BLOCKS = 500;
// Each level needs a list and item. Leave room for a paragraph and inline formatting.
const MAX_DEPTH = 7;

/** One independently valid message and its own escaped fallback. */
class Page {
	private html = '';
	private plain: string[] = [];
	private depth = 0;
	private size = 0;
	private blocks = 0;

	private close(depth: number): void {
		while (this.depth > depth) {
			this.html += '</li></ul>';
			this.depth--;
		}
	}

	add(row: Row, length: number): boolean {
		const depth = Math.min(row.depth, MAX_DEPTH);
		const opened = Math.max(0, depth - this.depth);
		// Count each list, list item and its paragraph, including reopened parents.
		const cost = depth ? (opened ? opened * 3 : 2) : 1;
		const extra = Math.max(0, row.depth - depth);
		const prefix = extra ? '↳' + String(row.depth) + ' ' : '';
		const chars = length + (this.blocks ? 1 : 0) + prefix.length + Math.max(0, opened - 1);
		if (this.blocks + cost > MAX_BLOCKS || this.size + chars > MAX_TEXT) return false;
		this.blocks += cost;
		this.size += chars;
		this.close(depth);
		if (depth) {
			if (!opened) this.html += '</li><li>';
			while (this.depth < depth) {
				this.depth++;
				this.html += '<ul><li>';
				if (this.depth < depth) this.html += '…';
			}
			if (row.checked !== undefined) {
				this.html += row.checked ? '<input type="checkbox" checked>' : '<input type="checkbox">';
			}
			this.html += prefix + escapeHtml(row.text);
		} else {
			const safe = escapeHtml(row.text);
			this.html += '<p>' + (row.bold ? '<b>' + safe + '</b>' : safe) + '</p>';
		}
		const bullet = row.checked === undefined ? '• ' : row.checked ? '☑ ' : '☐ ';
		const indent = depth ? '  '.repeat(depth - 1) + bullet + prefix : '';
		this.plain.push(formatLine(indent + row.text, !!row.bold));
		return true;
	}

	finish(): RichNote {
		this.close(0);
		return { html: this.html, fallback: this.plain.join('\n') };
	}
}

export class NoteList {
	constructor(private readonly filters?: TaskFilters, private readonly cutoff?: string) {}

	private closedIndent: number | undefined;

	private excluded(text: string, indent: number): boolean {
		const { done, dated } = this.filters ?? {};
		if (done === undefined && dated === undefined && this.cutoff === undefined) return false;
		const task = parseTaskLine(text);
		if (done === false) {
			if (this.closedIndent !== undefined && indent > this.closedIndent) return task !== null;
			if (text.trim()) this.closedIndent = task?.done ? indent : undefined;
		}
		if (!task) return false;
		return (done !== undefined && done !== task.done)
			|| (dated !== undefined && dated !== Boolean(task.due))
			|| (this.cutoff !== undefined && (!task.due || task.due > this.cutoff));
	}

	private readonly rows: Row[] = [];
	private readonly levels: number[] = [];
	private fence = '';
	private hasCheckbox = false;

	heading(text: string): void {
		this.closedIndent = undefined;
		this.levels.length = 0;
		this.rows.push({ text, depth: 0, bold: true });
	}

	line(text: string): string | null {
		const marker = /^ {0,3}(\x60{3,}|~{3,})/.exec(text)?.[1];
		if (marker) {
			if (!this.fence) this.fence = marker;
			else if (marker.startsWith(this.fence) && marker === text.trim()) this.fence = '';
		}
		const indentation = text.match(/^[ \t]*/)?.[0].replace(/\t/g, '    ').length ?? 0;
		if (!this.fence && this.excluded(text, indentation)) {
			// A kept child belongs to the nearest retained ancestor, never a previous sibling.
			while ((this.levels[this.levels.length - 1] ?? -1) >= indentation) this.levels.pop();
			return null;
		}
		const item = this.fence ? null : /^([ \t]*)[-*+][ \t]+(?:\[([ xX])\](?:[ \t]+|$))?(.*)$/.exec(text);
		if (!item) {
			if (text.trim()) {
				this.levels.length = 0;
				this.rows.push({ text, depth: 0 });
			}
			return text;
		}
		const [, prefix = '', mark, label = ''] = item;
		while ((this.levels[this.levels.length - 1] ?? -1) > indentation) this.levels.pop();
		if (this.levels[this.levels.length - 1] !== indentation) this.levels.push(indentation);
		const checked = mark === undefined ? undefined : mark !== ' ';
		if (checked !== undefined) this.hasCheckbox = true;
		this.rows.push({ text: label, depth: this.levels.length, checked });
		return checked === undefined ? text : prefix + (checked ? '☑ ' : '☐ ') + label;
	}

	finish(fallback: string, title: string): string | RichNote[] {
		if (!this.hasCheckbox) return fallback;
		if (title) this.rows.unshift({ text: title, depth: 0, bold: true });
		const pages: RichNote[] = [];
		let page = new Page();
		for (const row of this.rows) {
			// Budget UTF-16 units before escaping. Never split a surrogate pair.
			const limit = MAX_TEXT - (row.depth > MAX_DEPTH ? 32 : Math.max(0, row.depth - 1));
			for (let i = 0; i < Math.max(1, row.text.length);) {
				let end = i + limit;
				if (end < row.text.length && /[\uDC00-\uDFFF]/.test(row.text.charAt(end))) end--;
				const text = row.text.slice(i, end);
				const piece = i === 0 ? { ...row, text } : { text, depth: 0 };
				i = end;
				if (!page.add(piece, text.length)) {
					pages.push(page.finish());
					page = new Page();
					if (!page.add(piece, text.length)) throw new Error('Rich message limit exceeded');
				}
			}
		}
		pages.push(page.finish());
		if (pages.length === 1 && pages[0]) pages[0].fallback = fallback;
		return pages;
	}
}
