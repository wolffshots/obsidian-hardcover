import { Notice, Plugin } from "obsidian";
import { HardcoverAPI } from "src/api/HardcoverAPI";
import SettingsTab from "./views/SettingsTab";
import { PluginSettings } from "./types";
import { SyncService } from "./services/SyncService";
import { ListSyncService } from "./services/ListSyncService";
import { MetadataService } from "./services/MetadataService";
import { FileUtils } from "./utils/FileUtils";
import { NoteService } from "./services/NoteService";
import { DEFAULT_SETTINGS } from "./config/defaultSettings";
import { SettingsMigrationService } from "./services/migrations";
import { EnvUtils } from "./utils/EnvUtils";
import { validateNoteTemplate } from "./utils/TemplateValidation";

export default class ObsidianHardcover extends Plugin {
	settings: PluginSettings;
	hardcoverAPI: HardcoverAPI;
	metadataService: MetadataService;
	noteService: NoteService;
	fileUtils: FileUtils;
	syncService: SyncService;
	listSyncService: ListSyncService;
	// a counter, because a debug sync and a full sync can overlap
	private runningLibrarySyncs = 0;

	get isLibrarySyncRunning(): boolean {
		return this.runningLibrarySyncs > 0;
	}
	envUtils: EnvUtils;

	async onload() {
		if (IS_DEV) {
			console.debug("Development mode");
		}

		await this.loadSettings();

		// Init services
		this.envUtils = new EnvUtils(this.app.vault);
		this.hardcoverAPI = new HardcoverAPI(this);
		this.fileUtils = new FileUtils();
		this.metadataService = new MetadataService(this.settings, this.fileUtils);
		this.noteService = new NoteService(this.app.vault, this.fileUtils, this);

		// Instantiate main service
		this.syncService = new SyncService(this);
		this.listSyncService = new ListSyncService(this);

		// Add command palette command
		this.addCommand({
			id: "sync-hardcover-library",
			name: "Sync library",
			callback: () => {
				void this.triggerSync();
			},
		});

		this.addCommand({
			id: "sync-hardcover-lists",
			name: "Sync lists",
			callback: () => {
				void this.triggerListSync();
			},
		});

		this.addRibbonIcon("book", "Sync Hardcover library", () => {
			void this.triggerSync();
		});

		// keep list notes pointing at existing book notes when book notes are renamed, moved or deleted
		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) =>
				this.listSyncService.onVaultChange(file, oldPath),
			),
		);
		this.registerEvent(
			this.app.vault.on("delete", (file) =>
				this.listSyncService.onVaultChange(file),
			),
		);

		// Add a settings tab to configure the plugin
		this.addSettingTab(new SettingsTab(this.app, this));
	}

	onunload() {
		this.listSyncService?.cancelPendingWork();
	}

	async getApiKey(): Promise<string | null> {
		// try to get API key from .env file
		const envApiKey = await this.envUtils.getHardcoverApiKey();
		if (envApiKey) {
			return envApiKey;
		}

		// try SecretStorage
		const secretName = this.settings.apiKey?.trim();
		if (secretName && secretName !== "") {
			const secret = this.app.secretStorage.getSecret(secretName);
			if (secret) {
				return secret;
			}
		}

		return null;
	}

	async loadSettings() {
		const savedData = await this.loadData();

		// ensure settings exist before service initialization
		this.settings = Object.assign({}, DEFAULT_SETTINGS, savedData);
		// fill list sync options that an older saved object does not have
		this.settings.listSync = {
			...DEFAULT_SETTINGS.listSync,
			...savedData?.listSync,
		};

		// check if migration is needed
		if (savedData) {
			const savedVersion = savedData.settingsVersion ?? 0;

			if (savedVersion < DEFAULT_SETTINGS.settingsVersion) {
				// apply migrations on clean old data
				this.settings = SettingsMigrationService.migrateSettings(
					this.settings,
					this.app,
				);

				// then merge with defaults to fill any missing properties
				this.settings = Object.assign({}, DEFAULT_SETTINGS, this.settings);

				// save the migrated settings
				await this.saveSettings();
				if (IS_DEV) {
					console.debug("Settings migration completed and saved");
				}
			}
		}
	}

	async saveSettings() {
		await this.saveData(this.settings);

		// only update if services are initialized
		if (this.hardcoverAPI) {
			this.hardcoverAPI.updateSettings(this.settings);
		}
		if (this.metadataService) {
			this.metadataService.updateSettings(this.settings);
		}
	}

	async resetSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS);
		await this.saveSettings();
		new Notice("Settings reset to defaults");
	}

	async validateSyncConstraints(): Promise<{
		isValid: boolean;
		errorMessage?: string;
	}> {
		const targetFolder = this.settings.targetFolder;
		const isRootOrEmpty = this.fileUtils.isRootOrEmpty(targetFolder);

		const apiKey = await this.getApiKey();

		const isApiKeyMissing = !apiKey || apiKey.trim() === "";

		if (isRootOrEmpty) {
			return {
				isValid: false,
				errorMessage:
					"Please specify a target folder in settings. Using the vault root is not allowed.",
			};
		}

		if (isApiKeyMissing) {
			return {
				isValid: false,
				errorMessage:
					"Please enter your Hardcover API key in the settings or in a .env file.",
			};
		}

		const templateValidation = validateNoteTemplate(this.settings.noteTemplate);

		if (!templateValidation.valid) {
			return {
				isValid: false,
				errorMessage: `Invalid note template: ${templateValidation.error}`,
			};
		}

		return { isValid: true };
	}

	async triggerSync(options?: { debugLimit?: number }): Promise<void> {
		const validation = await this.validateSyncConstraints();

		if (!validation.isValid) {
			new Notice(validation.errorMessage || "Sync validation failed");
			return;
		}

		await this.runLibrarySync(() => this.syncService.startSync(options));
	}

	async triggerSyncBooksByIds(bookIdsInput: string): Promise<void> {
		await this.runLibrarySync(() =>
			this.syncService.syncBooksByIds(bookIdsInput),
		);
	}

	// runs a library sync, then syncs the lists so they link to the book notes it created
	private async runLibrarySync(sync: () => Promise<void>): Promise<void> {
		this.runningLibrarySyncs++;
		try {
			await sync();
		} catch (error) {
			console.error("Sync failed:", error);
		} finally {
			this.runningLibrarySyncs--;
		}

		try {
			await this.listSyncService.syncAfterLibrarySync();
		} catch (error) {
			console.error("List sync after library sync failed:", error);
		}
	}

	async triggerListSync(): Promise<void> {
		const apiKey = await this.getApiKey();
		if (!apiKey || apiKey.trim() === "") {
			new Notice(
				"Please enter your Hardcover API key in the settings or in a .env file.",
			);
			return;
		}

		try {
			await this.listSyncService.startListSync();
		} catch (error) {
			console.error("List sync failed:", error);
			new Notice(`List sync failed: ${error.message}`);
		}
	}
}
