import { normalizePath, Notice, TAbstractFile, TFile } from "obsidian";
import ObsidianHardcover from "src/main";
import { HardcoverList, HardcoverListBook } from "src/types";
import { parseListSources } from "src/utils/ListSource";
import {
	BookNoteResolver,
	buildListBody,
	buildListFrontmatter,
	composeListNote,
	readFrontmatterNumber,
	selectListsByScope,
} from "./list/ListNoteBuilder";

interface FetchedList {
	list: HardcoverList;
	books: HardcoverListBook[];
}

// wait for a burst of renames or deletes (e.g. auto-organize moving many book notes) to end before rebuilding
const VAULT_CHANGE_DELAY_MS = 2000;

/**
 * Lifecycle of list notes (only while list sync is enabled in settings):
 * - "Sync lists" fetches the lists from Hardcover and writes one note per list.
 * - After every library sync, the lists are synced again, so books that just got a note now get a wikilink.
 * - When a book note is renamed, moved or deleted, the list notes are rebuilt from the lists fetched in this session,
 *   without API calls, so links never point at a missing note.
 * - Each build matches books to notes by the hardcoverBookId property at that moment, so the result is the same
 *   whatever order the syncs ran in.
 * All list jobs run one at a time, in the order they were requested.
 */
export class ListSyncService {
	// last fetched data of each list, by list id
	private fetchedLists = new Map<number, FetchedList>();
	private queue: Promise<void> = Promise.resolve();
	private vaultChangeTimer: number | null = null;

	constructor(private plugin: ObsidianHardcover) {}

	startListSync(): Promise<void> {
		return this.enqueue(() => this.syncLists());
	}

	// the library sync changes book notes, so lists are synced again afterwards
	syncAfterLibrarySync(): Promise<void> {
		const { enabled, scope } = this.plugin.settings.listSync;
		if (!enabled || (scope === "specific" && !this.hasSources())) {
			return Promise.resolve();
		}
		return this.enqueue(() => this.syncLists());
	}

	// called by the vault rename and delete events
	onVaultChange(file: TAbstractFile, oldPath?: string): void {
		if (!(file instanceof TFile) || file.extension !== "md") return;
		if (!this.plugin.settings.listSync.enabled) return;
		if (this.fetchedLists.size === 0) return;

		const bookFolder = normalizePath(this.plugin.settings.targetFolder);
		const touchesBookFolder = [file.path, oldPath].some(
			(path) => !!path && path.startsWith(`${bookFolder}/`),
		);
		if (!touchesBookFolder) return;

		if (this.vaultChangeTimer !== null) {
			window.clearTimeout(this.vaultChangeTimer);
		}
		this.vaultChangeTimer = window.setTimeout(() => {
			this.vaultChangeTimer = null;
			// a library sync moves notes, and it syncs the lists itself when it ends
			if (this.plugin.isLibrarySyncRunning) return;
			if (!this.plugin.settings.listSync.enabled) return;
			void this.enqueue(() => this.rebuildFetchedLists());
		}, VAULT_CHANGE_DELAY_MS);
	}

	cancelPendingWork(): void {
		if (this.vaultChangeTimer !== null) {
			window.clearTimeout(this.vaultChangeTimer);
			this.vaultChangeTimer = null;
		}
	}

	private hasSources(): boolean {
		return this.plugin.settings.listSync.sources.some(
			(source) => source.trim() !== "",
		);
	}

	private enqueue(job: () => Promise<void>): Promise<void> {
		const run = this.queue.then(job, job);
		// a failed job must not block the jobs after it
		this.queue = run.catch((error) => {
			console.error("List job failed:", error);
		});
		return run;
	}

	private getListFolder(): string | null {
		const listFolder = normalizePath(this.plugin.settings.listSync.folder || "");
		return this.plugin.fileUtils.isRootOrEmpty(listFolder) ? null : listFolder;
	}

	private async syncLists(): Promise<void> {
		if (!this.plugin.settings.listSync.enabled) {
			new Notice("List sync is turned off. Turn it on in the plugin settings.");
			return;
		}

		const listFolder = this.getListFolder();
		if (!listFolder) {
			new Notice(
				"Please specify a folder for your Hardcover lists. Using the vault root is not supported.",
			);
			return;
		}

		const failed: string[] = [];
		const lists = await this.collectLists(failed);
		if (lists === null) {
			return;
		}

		const notice = new Notice("Syncing Hardcover lists...", 0);
		let synced = 0;
		const fetched = new Map<number, FetchedList>();

		try {
			for (const list of lists) {
				// a profile entry and a list URL can both point at the same list
				if (fetched.has(list.id)) continue;

				notice.setMessage(`Fetching list ${list.name}...`);
				try {
					const books = await this.plugin.hardcoverAPI.fetchListBooks(list.id);
					fetched.set(list.id, { list, books });
				} catch (error) {
					console.error(`Failed to fetch list ${list.name}:`, error);
					failed.push(list.name);
				}
			}

			// index the vault after all API calls, so notes created in the meantime are included
			notice.setMessage("Writing list notes...");
			const bookNoteIndex = await this.buildBookNoteIndex();
			const listNoteIndex = await this.buildListNoteIndex(listFolder);

			for (const entry of fetched.values()) {
				try {
					await this.writeListNote(
						entry,
						listFolder,
						listNoteIndex.get(entry.list.id) ?? null,
						bookNoteIndex,
					);
					synced++;
				} catch (error) {
					console.error(`Failed to write list ${entry.list.name}:`, error);
					failed.push(entry.list.name);
				}
			}

			// keep only the lists that are still configured, so a rebuild never brings back a removed list.
			// After a failure, keep the earlier data too, so a short API outage does not stop the rebuilds
			this.fetchedLists =
				failed.length > 0 ? new Map([...this.fetchedLists, ...fetched]) : fetched;
		} finally {
			notice.hide();
		}

		let message = `Synced ${synced} Hardcover list${synced === 1 ? "" : "s"}.`;
		if (failed.length > 0) {
			message += ` Failed: ${failed.join(", ")}. Check the console for details.`;
		}
		new Notice(message);
	}

	// returns the lists that the scope setting selects, or null when there is nothing to sync
	private async collectLists(
		failed: string[],
	): Promise<HardcoverList[] | null> {
		const { scope } = this.plugin.settings.listSync;

		if (scope !== "specific") {
			try {
				const myLists = await this.plugin.hardcoverAPI.fetchMyLists();
				return selectListsByScope(myLists, scope);
			} catch (error) {
				console.error("Failed to fetch your lists:", error);
				failed.push("your lists");
				return [];
			}
		}

		const { sources, invalid } = parseListSources(
			this.plugin.settings.listSync.sources,
		);
		if (invalid.length > 0) {
			new Notice(
				`Skipped entries that are not Hardcover lists: ${invalid.join(", ")}`,
			);
		}
		if (sources.length === 0) {
			new Notice("No Hardcover lists to sync. Add a list URL in settings.");
			return null;
		}

		const lists: HardcoverList[] = [];
		for (const source of sources) {
			const label = source.slug
				? `@${source.username}/lists/${source.slug}`
				: `@${source.username}`;
			try {
				const found = await this.plugin.hardcoverAPI.fetchListsByOwner(
					source.username,
					source.slug,
				);
				// a profile means the public lists of that user, even when it is your own profile
				const selected = source.slug
					? found
					: selectListsByScope(found, "public");
				if (selected.length === 0) {
					failed.push(`${label} (not found or private)`);
				}
				lists.push(...selected);
			} catch (error) {
				console.error(`Failed to fetch ${label}:`, error);
				failed.push(label);
			}
		}
		return lists;
	}

	// rebuilds the notes of the lists fetched in this session, without API calls
	private async rebuildFetchedLists(): Promise<void> {
		const listFolder = this.getListFolder();
		if (!listFolder || this.fetchedLists.size === 0) return;

		const bookNoteIndex = await this.buildBookNoteIndex();
		const listNoteIndex = await this.buildListNoteIndex(listFolder);

		for (const entry of this.fetchedLists.values()) {
			const listNote = listNoteIndex.get(entry.list.id);
			// the user deleted this list note, so do not bring it back until the next list sync
			if (!listNote) continue;

			try {
				await this.writeListNote(entry, listFolder, listNote, bookNoteIndex);
			} catch (error) {
				console.error(`Failed to rebuild list ${entry.list.name}:`, error);
			}
		}
	}

	private async buildBookNoteIndex(): Promise<Map<number, TFile>> {
		return this.buildIndex(
			normalizePath(this.plugin.settings.targetFolder),
			"hardcoverBookId",
		);
	}

	private async buildListNoteIndex(
		listFolder: string,
	): Promise<Map<number, TFile>> {
		return this.buildIndex(listFolder, "hardcoverListId");
	}

	// maps the id in a frontmatter property to its note
	private async buildIndex(
		folder: string,
		key: string,
	): Promise<Map<number, TFile>> {
		const index = new Map<number, TFile>();
		for (const file of this.plugin.noteService.getMarkdownFiles(folder)) {
			// the metadata cache can lag behind a note that was just created, so readId falls back to the file
			const id = await this.readId(file, key);
			if (id !== null && !index.has(id)) {
				index.set(id, file);
			}
		}
		return index;
	}

	private async writeListNote(
		{ list, books }: FetchedList,
		listFolder: string,
		existingFile: TFile | null,
		bookNoteIndex: Map<number, TFile>,
	): Promise<void> {
		const { vault, fileManager, metadataCache } = this.plugin.app;
		const fileUtils = this.plugin.fileUtils;
		const ownerFolder = `${listFolder}/${fileUtils.sanitizeFolderName(`@${list.user.username}`)}`;
		const target = existingFile
			? { path: existingFile.path, file: existingFile }
			: await this.resolveNewListNotePath(list, ownerFolder);
		const notePath = target.path;

		// always a wikilink to the synced book note, whatever the vault link settings are
		const resolveBookNote: BookNoteResolver = (bookId) => {
			const bookFile = bookNoteIndex.get(bookId);
			if (!bookFile) return null;
			return {
				linktext: metadataCache.fileToLinktext(bookFile, notePath, true),
				path: bookFile.path,
			};
		};

		const newBody = buildListBody(list, books, resolveBookNote, fileUtils);

		let file = target.file;
		if (file) {
			const existingContent = await vault.read(file);
			const newContent = composeListNote(existingContent, newBody);
			if (newContent !== existingContent) {
				await vault.modify(file, newContent);
			}
		} else {
			await this.plugin.noteService.ensureFolderExists(ownerFolder);
			file = await vault.create(notePath, composeListNote(null, newBody));
		}

		await fileManager.processFrontMatter(file, (frontmatter) => {
			Object.assign(frontmatter, buildListFrontmatter(list));
		});
	}

	/**
	 * Picks the path of a list note that the index did not find.
	 * A file already at the path is used only when it belongs to this list, so a note the user wrote,
	 * or the note of another list with the same name, is never overwritten. Names are compared without case
	 * because Windows and macOS file systems ignore case.
	 */
	private async resolveNewListNotePath(
		list: HardcoverList,
		ownerFolder: string,
	): Promise<{ path: string; file: TFile | null }> {
		const fileUtils = this.plugin.fileUtils;
		const baseName =
			fileUtils.sanitizeFilename(fileUtils.normalizeText(list.name)) ||
			String(list.id);
		const candidates = [
			`${ownerFolder}/${baseName}.md`,
			`${ownerFolder}/${baseName} (${list.id}).md`,
		];
		const existing = this.plugin.noteService.getMarkdownFiles(ownerFolder);

		for (const candidate of candidates) {
			const match = existing.find(
				(file) => file.path.toLowerCase() === candidate.toLowerCase(),
			);
			if (!match) {
				return { path: candidate, file: null };
			}
			if ((await this.readId(match, "hardcoverListId")) === list.id) {
				return { path: match.path, file: match };
			}
		}

		throw new Error(
			`Cannot create a note for list ${list.name}: ${candidates.join(" and ")} already exist`,
		);
	}

	// reads a numeric frontmatter property, from the metadata cache or from the file when the cache lags behind
	private async readId(file: TFile, key: string): Promise<number | null> {
		const cached: unknown =
			this.plugin.app.metadataCache.getFileCache(file)?.frontmatter?.[key];
		if (typeof cached === "number") return cached;
		return readFrontmatterNumber(
			await this.plugin.app.vault.cachedRead(file),
			key,
		);
	}
}
