import { SettingGroup } from 'obsidian';
import type MSXDTelegramPlugin from '../main';
import { AdvancedModal } from './advanced-modal';
import { SettingsSection } from './section';

/** A button into the settings most setups can leave alone. */
export class AdvancedSection implements SettingsSection {
	private readonly plugin: MSXDTelegramPlugin;

	constructor(plugin: MSXDTelegramPlugin) {
		this.plugin = plugin;
	}

	render(containerEl: HTMLElement): void {
		new SettingGroup(containerEl)
			.setHeading('Advanced')
			.addSetting((setting) => {
				setting
					.setName('Advanced options')
					.setDesc('Links from task replies back to your notes.')
					.addButton((button) => {
						button.setButtonText('Open').onClick(() => {
							new AdvancedModal(this.plugin).open();
						});
					});
			});
	}

	dispose(): void {
		// Nothing is redrawn after render, so there is nothing to let go of.
	}
}
