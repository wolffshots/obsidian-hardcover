import { Setting, SettingDefinition } from "obsidian";
import ObsidianHardcover from "src/main";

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
): SettingDefinition[] {
	return [
		{
			name: "Lists to sync",
			desc: LIST_SOURCES_DESC,
			render: (setting) => configureListSourcesSetting(setting, plugin),
		},
		{
			name: "Lists folder",
			desc: LIST_FOLDER_DESC,
			render: (setting) => configureListFolderSetting(setting, plugin),
		},
		{
			name: "Sync Hardcover lists",
			render: (setting) => configureListSyncButtonSetting(setting, plugin),
		},
	];
}
