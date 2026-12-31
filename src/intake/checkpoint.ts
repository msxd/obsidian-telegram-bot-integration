import type { App } from 'obsidian';

export interface Pending {
	id: number;
	marker: string;
	path: string;
	media: string[];
	sending: boolean;
}

type Cleanup = Pick<Pending, 'path' | 'marker'>;

interface State {
	cleanup?: Cleanup[];
	offset: number;
	pending?: Pending;
}

/** Only one unconfirmed operation per bot. Never store message bodies or tokens. */
export class Checkpoint {
	private readonly key: string;
	private state: State;

	constructor(private readonly app: App, token: string, legacy: number) {
		const bot = /^(\d+):/.exec(token)?.[1] ?? 'unknown';
		this.key = 'msxd-intake-' + bot;
		const stored = app.loadLocalStorage(this.key) as State | null;
		if (stored) {
			if (!Number.isSafeInteger(stored.offset) || stored.offset < 0) throw new Error('Invalid intake checkpoint');
			this.state = stored;
		} else {
			const owner = app.loadLocalStorage('msxd-offset-migrated') as unknown;
			const local: unknown = app.loadLocalStorage('msxd-telegram-offset');
			const offset = typeof local === 'number' && Number.isSafeInteger(local) && local > 0 ? local : legacy;
			this.state = { offset: owner ? 0 : offset };
			app.saveLocalStorage(this.key, this.state);
			if (!owner) app.saveLocalStorage('msxd-offset-migrated', true);
		}
	}

	get offset(): number { return this.state.offset; }

	begin(id: number): Pending {
		if (this.state.pending?.id === id) return this.state.pending;
		return { id, marker: '<!-- tvb:' + crypto.randomUUID() + ' -->', path: '', media: [], sending: false };
	}

	save(pending: Pending): void {
		this.store({ ...this.state, pending });
	}

	async confirm(pending: Pending): Promise<void> {
		const { id, path, marker } = pending;
		const cleanup = [...(this.state.cleanup ?? [])];
		if (path) cleanup.push({ path, marker });
		// The offset and the outstanding cleanup must survive a crash together.
		this.store({ offset: id + 1, cleanup });
		if (path) await this.clean({ path, marker });
	}

	async retryCleanup(): Promise<void> {
		for (const item of this.state.cleanup ?? []) await this.clean(item);
	}

	private async clean({ path, marker }: Cleanup): Promise<void> {
		try {
			if (!/^<!-- tvb:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12} -->$/.test(marker)) return;
			const vault = this.app.vault;
			const file = vault.getFileByPath(path);
			if (file && file.path === path && file.extension.toLowerCase() === 'md' && /\.md$/i.test(path)) {
				const text = await vault.read(file);
				if (text.includes(marker)) {
					await vault.process(file, (current) => {
						// Only remove this exact, standalone comment and its own separator.
						const index = current.indexOf(marker);
						if (index < 0 || index !== current.lastIndexOf(marker)) return current;
						const before = current.slice(0, index);
						const after = current.slice(index + marker.length);
						if ((before && !before.endsWith('\n')) || (after && !/^\r?\n/.test(after))) return current;
						const prefix = before.replace(/(\r?\n)\r?\n$/, '$1');
						return prefix + after.replace(/^\r?\n/, '');
					});
				}
			}
			// A newer receiver may have advanced while vault.process was awaiting I/O.
			if (JSON.stringify(this.app.loadLocalStorage(this.key)) !== JSON.stringify(this.state)) return;
			const cleanup = this.state.cleanup?.filter((item) => item.marker !== marker);
			this.store({ ...this.state, cleanup });
		} catch {
			// Delivery is already confirmed. Keep the job for the next poll.
			console.warn('Telegram Vault Bot: temporary marker cleanup will be retried.');
		}
	}

	private store(state: State): void {
		this.app.saveLocalStorage(this.key, state);
		const stored: unknown = this.app.loadLocalStorage(this.key);
		if (JSON.stringify(stored) !== JSON.stringify(state)) throw new Error('Intake checkpoint was not persisted');
		this.state = state;
	}
}
