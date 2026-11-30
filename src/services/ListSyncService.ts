import { normalizePath, Notice, TFile } from "obsidian";
import ObsidianHardcover from "src/main";
import { HardcoverList } from "src/types";
import { parseListSources } from "src/utils/ListSource";
import {
	BookNoteResolver,
	buildListBody,
	buildListFrontmatter,
	mergeWithUserContent,
} from "./list/ListNoteBuilder";

export class ListSyncService {
	constructor(private plugin: ObsidianHardcover) {}

	async startListSync(): Promise<void> {
		const { sources: rawSources, folder } = this.plugin.settings.listSync;
		const listFolder = normalizePath(folder || "");

		if (this.plugin.fileUtils.isRootOrEmpty(listFolder)) {
			new Notice(
				"Please specify a folder for your Hardcover lists. Using the vault root is not supported.",
			);
			return;
		}

		const { sources, invalid } = parseListSources(rawSources);
		if (invalid.length > 0) {
			new Notice(`Skipped entries that are not Hardcover lists: ${invalid.join(", ")}`);
		}
		if (sources.length === 0) {
			new Notice("No Hardcover lists to sync. Add a list URL in settings.");
			return;
		}

		const notice = new Notice("Syncing Hardcover lists...", 0);
		let synced = 0;
		const failed: string[] = [];

		try {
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
					if (found.length === 0) {
						failed.push(`${label} (not found or private)`);
					}
					lists.push(...found);
				} catch (error) {
					console.error(`Failed to fetch ${label}:`, error);
					failed.push(label);
				}
			}

			const bookNoteIndex = this.plugin.noteService.buildNoteIndex();
			const listNoteIndex = this.buildListNoteIndex(listFolder);
			const writtenListIds = new Set<number>();

			for (const list of lists) {
				// a profile entry and a list URL can both point at the same list
				if (writtenListIds.has(list.id)) continue;
				writtenListIds.add(list.id);

				notice.setMessage(`Syncing list ${list.name}...`);
				try {
					const listBooks = await this.plugin.hardcoverAPI.fetchListBooks(
						list.id,
					);
					await this.writeListNote(
						list,
						listBooks,
						listFolder,
						listNoteIndex.get(list.id) ?? null,
						bookNoteIndex,
					);
					synced++;
				} catch (error) {
					console.error(`Failed to sync list ${list.name}:`, error);
					failed.push(list.name);
				}
			}
		} finally {
			notice.hide();
		}

		let message = `Synced ${synced} Hardcover list${synced === 1 ? "" : "s"}.`;
		if (failed.length > 0) {
			message += ` Failed: ${failed.join(", ")}. Check the console for details.`;
		}
		new Notice(message);
	}

	private buildListNoteIndex(listFolder: string): Map<number, TFile> {
		const index = new Map<number, TFile>();
		for (const file of this.plugin.noteService.getMarkdownFiles(listFolder)) {
			const frontmatter =
				this.plugin.app.metadataCache.getFileCache(file)?.frontmatter;
			if (frontmatter && typeof frontmatter.hardcoverListId === "number") {
				index.set(frontmatter.hardcoverListId, file);
			}
		}
		return index;
	}

	private async writeListNote(
		list: HardcoverList,
		listBooks: Parameters<typeof buildListBody>[1],
		listFolder: string,
		existingFile: TFile | null,
		bookNoteIndex: Map<number, TFile>,
	): Promise<void> {
		const fileUtils = this.plugin.fileUtils;
		const ownerFolder = `${listFolder}/${fileUtils.sanitizeFolderName(`@${list.user.username}`)}`;
		const notePath =
			existingFile?.path ??
			`${ownerFolder}/${fileUtils.sanitizeFilename(fileUtils.normalizeText(list.name)) || String(list.id)}.md`;

		// always a wikilink to the synced book note, whatever the vault link settings are
		const resolveBookNote: BookNoteResolver = (bookId) => {
			const bookFile = bookNoteIndex.get(bookId);
			if (!bookFile) return null;
			return this.plugin.app.metadataCache.fileToLinktext(
				bookFile,
				notePath,
				true,
			);
		};

		const newBody = buildListBody(list, listBooks, resolveBookNote, fileUtils);
		const frontmatterData = buildListFrontmatter(list);

		let file = existingFile ?? this.plugin.app.vault.getFileByPath(notePath);
		if (file) {
			const existingFrontmatter = {
				...(this.plugin.app.metadataCache.getFileCache(file)?.frontmatter ??
					{}),
			};
			const existingContent = await this.plugin.app.vault.read(file);
			await this.plugin.app.vault.modify(
				file,
				mergeWithUserContent(newBody, existingContent),
			);
			await this.plugin.app.fileManager.processFrontMatter(
				file,
				(frontmatter) => {
					Object.assign(frontmatter, existingFrontmatter, frontmatterData);
				},
			);
			return;
		}

		await this.plugin.noteService.ensureFolderExists(ownerFolder);
		file = await this.plugin.app.vault.create(notePath, newBody + "\n");
		await this.plugin.app.fileManager.processFrontMatter(file, (frontmatter) => {
			Object.assign(frontmatter, frontmatterData);
		});
	}
}
