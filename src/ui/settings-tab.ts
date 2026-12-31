import { App, PluginSettingTab } from 'obsidian';
import type MSXDTelegramPlugin from '../main';
import { AdvancedSection } from './advanced-section';
import { AllowedChatsSection } from './allowed-chats-section';
import { CommandsSection } from './commands-section';
import { InboxSection } from './inbox-section';
import { IntakeSection } from './intake-section';
import { SettingsSection } from './section';
import { TokenSection } from './token-section';

export class MSXDPluginSettingTab extends PluginSettingTab {
	private readonly sections: SettingsSection[];

	constructor(app: App, plugin: MSXDTelegramPlugin) {
		super(app, plugin);
		this.sections = [
			new TokenSection(plugin),
			new AllowedChatsSection(plugin),
			new InboxSection(plugin),
			new IntakeSection(plugin),
			new CommandsSection(plugin),
			new AdvancedSection(plugin),
		];
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		for (const section of this.sections) {
			section.render(containerEl);
		}
	}

	hide(): void {
		for (const section of this.sections) {
			section.dispose();
		}
		super.hide();
	}
}
