import { Setting, SettingDefinition } from "obsidian";
import ObsidianHardcover from "src/main";
import { ListSyncScope } from "src/types";

const LIST_SCOPE_DESC =
	"Which lists to sync. Public, private and all refer to your own lists. Followers-only lists count as private.";

const LIST_SOURCES_DESC =
	"One per line. Use a list URL (https://hardcover.app/@user/lists/list-name) to sync one list, or a profile (@user) to sync every public list of that user.";

const LIST_FOLDER_DESC =
	"The folder where list notes will be stored (will be created if it doesn't exist). Each list owner gets a subfolder.";

function configureListSourcesSetting(
	setting: Setting,
	plugin: ObsidianHardcover,
): void {
	setting.controlEl.empty();
	setting.setName("Lists to sync").setDesc(LIST_SOURCES_DESC);

	setting.addTextArea((textarea) => {
		textarea
			.setPlaceholder(
				"https://hardcover.app/@user/lists/list-name\n@user",
			)
			.setValue(plugin.settings.listSync.sources.join("\n"))
			.onChange(async (value) => {
				plugin.settings.listSync = {
					...plugin.settings.listSync,
					sources: value
						.split("\n")
						.map((line) => line.trim())
						.filter((line) => line !== ""),
				};
				await plugin.saveSettings();
			});
		textarea.inputEl.rows = 4;
	});
}

function configureListFolderSetting(
	setting: Setting,
	plugin: ObsidianHardcover,
): void {
	setting.controlEl.empty();
	setting.setName("Lists folder").setDesc(LIST_FOLDER_DESC);

	setting.addText((text) =>
		text
			.setPlaceholder("HardcoverLists")
			.setValue(plugin.settings.listSync.folder)
			.onChange(async (value) => {
				plugin.settings.listSync = {
					...plugin.settings.listSync,
					folder: value,
				};
				await plugin.saveSettings();
			}),
	);
}

function configureListSyncButtonSetting(
	setting: Setting,
	plugin: ObsidianHardcover,
): void {
	setting.controlEl.empty();
	setting
		.setName("Sync Hardcover lists")
		.setDesc(
			"Create or update one note per list, with books in list order. Books that are in your synced library get a wikilink to their book note. Every book and author also links to Hardcover.",
		);

	setting.addButton((btn) => {
		const buttonText = "Sync lists";
		btn.setButtonText(buttonText);
		btn.onClick(async () => {
			btn.setButtonText("Syncing...");
			btn.setDisabled(true);
			try {
				await plugin.triggerListSync();
			} finally {
				btn.setButtonText(buttonText);
				btn.setDisabled(false);
			}
		});
	});
}

export function getListSyncSettingDefinitions(
	plugin: ObsidianHardcover,
	onSettingsChanged: () => void,
): SettingDefinition[] {
	const enabled = () => plugin.settings.listSync.enabled;

	return [
		{
			name: "Sync lists",
			desc: "Create one note per Hardcover list. Lists also sync after every library sync.",
			render: (setting) => {
				setting.controlEl.empty();
				setting.addToggle((toggle) =>
					toggle
						.setValue(plugin.settings.listSync.enabled)
						.onChange(async (value) => {
							plugin.settings.listSync = {
								...plugin.settings.listSync,
								enabled: value,
							};
							await plugin.saveSettings();
							onSettingsChanged();
						}),
				);
			},
		},
		{
			name: "Lists to include",
			desc: LIST_SCOPE_DESC,
			visible: enabled,
			render: (setting) => {
				setting.controlEl.empty();
				setting.addDropdown((dropdown) =>
					dropdown
						.addOption("all", "All my lists")
						.addOption("public", "My public lists")
						.addOption("private", "My private lists")
						.addOption("specific", "Specific lists")
						.setValue(plugin.settings.listSync.scope)
						.onChange(async (value: ListSyncScope) => {
							plugin.settings.listSync = {
								...plugin.settings.listSync,
								scope: value,
							};
							await plugin.saveSettings();
							onSettingsChanged();
						}),
				);
			},
		},
		{
			name: "Lists to sync",
			desc: LIST_SOURCES_DESC,
			visible: () => enabled() && plugin.settings.listSync.scope === "specific",
			render: (setting) => configureListSourcesSetting(setting, plugin),
		},
		{
			name: "Lists folder",
			desc: LIST_FOLDER_DESC,
			visible: enabled,
			render: (setting) => configureListFolderSetting(setting, plugin),
		},
		{
			name: "Sync Hardcover lists",
			visible: enabled,
			render: (setting) => configureListSyncButtonSetting(setting, plugin),
		},
	];
}
