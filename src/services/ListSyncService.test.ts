import { TFile } from "obsidian";
import { DEFAULT_SETTINGS } from "src/config/defaultSettings";
import { HardcoverList, HardcoverListBook, PluginSettings } from "src/types";
import { FileUtils } from "src/utils/FileUtils";
import { CONTENT_DELIMITER } from "src/config/constants";
import { ListSyncService } from "./ListSyncService";

jest.mock("obsidian", () => {
	class TFile {
		path = "";
		extension = "md";
		get basename(): string {
			return this.path.split("/").pop()!.replace(/\.md$/, "");
		}
	}
	class Notice {
		setMessage(): void {}
		hide(): void {}
	}
	return {
		TFile,
		TFolder: class {},
		Notice,
		normalizePath: (p: string) => p.replace(/^\/+|\/+$/g, ""),
	};
});

// ---- a small in-memory vault -------------------------------------------------

function parseFrontmatter(content: string): Record<string, unknown> | null {
	const match = content.match(/^---\n([\s\S]*?)\n---\n?/);
	if (!match) return null;
	const data: Record<string, unknown> = {};
	for (const line of match[1].split("\n")) {
		const [key, ...rest] = line.split(":");
		const raw = rest.join(":").trim();
		data[key.trim()] =
			raw === "true" ? true : raw === "false" ? false : /^\d+$/.test(raw) ? Number(raw) : raw;
	}
	return data;
}

function serializeFrontmatter(data: Record<string, unknown>): string {
	const lines = Object.entries(data).map(([k, v]) => `${k}: ${v}`);
	return `---\n${lines.join("\n")}\n---\n`;
}

class FakeVault {
	files = new Map<string, { file: TFile; content: string }>();
	// paths whose frontmatter Obsidian has indexed; a new note is missing until indexCache() runs
	indexed = new Set<string>();

	add(path: string, content: string, indexed = true): TFile {
		const file = Object.assign(new TFile(), { path });
		this.files.set(path, { file, content });
		if (indexed) this.indexed.add(path);
		return file;
	}

	rename(oldPath: string, newPath: string): TFile {
		const entry = this.files.get(oldPath)!;
		this.files.delete(oldPath);
		entry.file.path = newPath;
		this.files.set(newPath, entry);
		if (this.indexed.delete(oldPath)) this.indexed.add(newPath);
		return entry.file;
	}

	remove(path: string): TFile {
		const entry = this.files.get(path)!;
		this.files.delete(path);
		this.indexed.delete(path);
		return entry.file;
	}

	content(path: string): string {
		return this.files.get(path)!.content;
	}

	filesIn(folder: string): TFile[] {
		return [...this.files.values()]
			.map((e) => e.file)
			.filter((f) => f.path.startsWith(`${folder}/`));
	}

	api = {
		read: async (file: TFile) => this.content(file.path),
		cachedRead: async (file: TFile) => this.content(file.path),
		modify: async (file: TFile, content: string) => {
			this.files.get(file.path)!.content = content;
		},
		create: async (path: string, content: string) => this.add(path, content, false),
		getFileByPath: (path: string) => this.files.get(path)?.file ?? null,
	};

	metadataCache = {
		getFileCache: (file: TFile) =>
			this.indexed.has(file.path)
				? { frontmatter: parseFrontmatter(this.content(file.path)) ?? undefined }
				: null,
		fileToLinktext: (file: TFile) => file.path.replace(/\.md$/, ""),
	};

	fileManager = {
		processFrontMatter: async (
			file: TFile,
			fn: (frontmatter: Record<string, unknown>) => void,
		) => {
			const content = this.content(file.path);
			const data = parseFrontmatter(content) ?? {};
			const body = content.replace(/^---\n[\s\S]*?\n---\n?/, "");
			fn(data);
			this.files.get(file.path)!.content = serializeFrontmatter(data) + body;
		},
	};
}

// ---- fixtures -----------------------------------------------------------------

const cosmere: HardcoverList = {
	id: 382114,
	name: "Sanderson Cosmere Reading Order",
	slug: "sanderson-cosmere-reading-order",
	description: "",
	ranked: true,
	books_count: 2,
	privacy_setting_id: 1,
	user: { username: "jadon" },
};

const cosmereBooks: HardcoverListBook[] = [
	{
		position: 0,
		book: { id: 369692, title: "Mistborn: The Final Empire", slug: "mistborn", release_year: 2006 },
	},
	{
		position: 1,
		book: { id: 602482, title: "Tress of the Emerald Sea", slug: "tress-of-the-emerald-sea", release_year: 2023 },
	},
];

const privateList: HardcoverList = {
	...cosmere,
	id: 5,
	name: "Secret Picks",
	slug: "secret-picks",
	privacy_setting_id: 3,
};
const PRIVATE_LIST_NOTE = "HardcoverLists/@jadon/Secret Picks.md";

const LIST_NOTE = "HardcoverLists/@jadon/Sanderson Cosmere Reading Order.md";
const MISTBORN_NOTE = "HardcoverBooks/Mistborn (2006).md";
const TRESS_NOTE = "HardcoverBooks/Tress of the Emerald Sea (2023).md";

function bookNote(id: number): string {
	return `---\nhardcoverBookId: ${id}\ntitle: x\n---\n# Book\n`;
}

describe("ListSyncService lifecycle", () => {
	let vault: FakeVault;
	let settings: PluginSettings;
	let plugin: any;
	let service: ListSyncService;

	beforeEach(() => {
		jest.useFakeTimers();
		(global as any).window = globalThis;

		vault = new FakeVault();
		settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
		settings.listSync = {
			enabled: true,
			scope: "specific",
			sources: ["https://hardcover.app/@jadon/lists/sanderson-cosmere-reading-order"],
			folder: "HardcoverLists",
		};

		plugin = {
			settings,
			isLibrarySyncRunning: false,
			fileUtils: new FileUtils(),
			app: {
				vault: vault.api,
				metadataCache: vault.metadataCache,
				fileManager: vault.fileManager,
			},
			noteService: {
				getMarkdownFiles: (folder: string) => vault.filesIn(folder),
				ensureFolderExists: jest.fn(),
			},
			hardcoverAPI: {
				fetchListsByOwner: jest.fn(async () => [cosmere]),
				fetchMyLists: jest.fn(async () => [cosmere, privateList]),
				fetchListBooks: jest.fn(async () => cosmereBooks),
			},
		};

		service = new ListSyncService(plugin);
	});

	afterEach(() => {
		jest.useRealTimers();
		jest.restoreAllMocks();
	});

	const listNote = () => vault.content(LIST_NOTE);

	async function flushVaultChange(): Promise<void> {
		jest.advanceTimersByTime(2000);
		// let the queued rebuild finish
		for (let i = 0; i < 20; i++) await Promise.resolve();
		await (service as any).queue;
	}

	it("writes plain titles for books without a note, then wikilinks after a library sync creates them", async () => {
		await service.startListSync();
		expect(listNote()).toContain("1. Mistborn: The Final Empire ([Hardcover]");
		expect(listNote()).not.toContain("[[");

		// the library sync creates a note that Obsidian has not indexed yet
		vault.add(MISTBORN_NOTE, bookNote(369692), false);
		await service.syncAfterLibrarySync();

		expect(listNote()).toContain(
			"1. [[HardcoverBooks/Mistborn (2006)|Mistborn: The Final Empire]] ([Hardcover]",
		);
		expect(listNote()).toContain("2. Tress of the Emerald Sea ([Hardcover]");
	});

	it("builds the same note whatever order the syncs ran in", async () => {
		vault.add(MISTBORN_NOTE, bookNote(369692));
		vault.add(TRESS_NOTE, bookNote(602482));
		await service.startListSync();
		const listFirstThenBooks = listNote();

		vault = new FakeVault();
		plugin.app = { vault: vault.api, metadataCache: vault.metadataCache, fileManager: vault.fileManager };
		service = new ListSyncService(plugin);
		await service.startListSync();
		vault.add(MISTBORN_NOTE, bookNote(369692), false);
		vault.add(TRESS_NOTE, bookNote(602482), false);
		await service.syncAfterLibrarySync();

		expect(listNote()).toBe(listFirstThenBooks);
	});

	it("rebuilds links without API calls when a book note is renamed", async () => {
		vault.add(MISTBORN_NOTE, bookNote(369692));
		await service.startListSync();
		const apiCalls = plugin.hardcoverAPI.fetchListBooks.mock.calls.length;

		const moved = vault.rename(MISTBORN_NOTE, "HardcoverBooks/Brandon Sanderson/Mistborn (2006).md");
		service.onVaultChange(moved, MISTBORN_NOTE);
		await flushVaultChange();

		expect(listNote()).toContain("[[HardcoverBooks/Brandon Sanderson/Mistborn (2006)|Mistborn: The Final Empire]]");
		expect(plugin.hardcoverAPI.fetchListBooks.mock.calls.length).toBe(apiCalls);
	});

	it("drops the wikilink when a book note is deleted", async () => {
		vault.add(MISTBORN_NOTE, bookNote(369692));
		await service.startListSync();
		expect(listNote()).toContain("[[HardcoverBooks/Mistborn (2006)|");

		service.onVaultChange(vault.remove(MISTBORN_NOTE));
		await flushVaultChange();

		expect(listNote()).not.toContain("[[");
		expect(listNote()).toContain("1. Mistborn: The Final Empire ([Hardcover]");
	});

	it("leaves vault changes to the library sync while it runs", async () => {
		vault.add(MISTBORN_NOTE, bookNote(369692));
		await service.startListSync();
		const before = listNote();

		plugin.isLibrarySyncRunning = true;
		service.onVaultChange(vault.remove(MISTBORN_NOTE));
		await flushVaultChange();

		expect(listNote()).toBe(before);
	});

	it("ignores changes outside the book folder", async () => {
		await service.startListSync();
		const spy = jest.spyOn(service as any, "rebuildFetchedLists");

		service.onVaultChange(vault.add("Journal/today.md", "hi"));
		await flushVaultChange();

		expect(spy).not.toHaveBeenCalled();
	});

	it("keeps custom frontmatter and the content below the delimiter", async () => {
		await service.startListSync();
		vault.files.get(LIST_NOTE)!.content = listNote()
			.replace("---\n", "---\nmyTag: keep\n")
			.concat("\nMy reading notes\n");
		// Obsidian has not indexed the edit yet
		vault.indexed.delete(LIST_NOTE);

		vault.add(MISTBORN_NOTE, bookNote(369692));
		await service.syncAfterLibrarySync();

		expect(listNote()).toContain("myTag: keep");
		expect(listNote()).toContain("hardcoverListId: 382114");
		expect(listNote()).toContain(`${CONTENT_DELIMITER}\n\nMy reading notes\n`);
		expect(listNote()).toContain("[[HardcoverBooks/Mistborn (2006)|");
		expect(listNote().match(/^# /gm)).toHaveLength(1);
	});

	it("updates the existing note by list id after the list is renamed on Hardcover", async () => {
		await service.startListSync();
		plugin.hardcoverAPI.fetchListsByOwner.mockResolvedValue([{ ...cosmere, name: "Cosmere Order" }]);

		await service.startListSync();

		expect(vault.filesIn("HardcoverLists")).toHaveLength(1);
		expect(listNote()).toContain("# Cosmere Order");
	});

	it("runs overlapping list jobs one at a time without duplicate notes", async () => {
		await Promise.all([
			service.startListSync(),
			service.syncAfterLibrarySync(),
			service.startListSync(),
		]);

		expect(vault.filesIn("HardcoverLists")).toHaveLength(1);
	});

	it("does not bring back a list note that the user deleted until the next list sync", async () => {
		vault.add(MISTBORN_NOTE, bookNote(369692));
		await service.startListSync();
		vault.remove(LIST_NOTE);

		service.onVaultChange(vault.remove(MISTBORN_NOTE));
		await flushVaultChange();
		expect(vault.files.has(LIST_NOTE)).toBe(false);

		await service.startListSync();
		expect(vault.files.has(LIST_NOTE)).toBe(true);
	});

	it("skips the list sync after a library sync when no lists are configured", async () => {
		settings.listSync.sources = [];
		await service.syncAfterLibrarySync();

		expect(plugin.hardcoverAPI.fetchListsByOwner).not.toHaveBeenCalled();
	});

	it("keeps working after a failed job", async () => {
		jest.spyOn(console, "error").mockImplementation(() => {});
		plugin.hardcoverAPI.fetchListBooks.mockRejectedValueOnce(new Error("boom"));
		await service.startListSync();
		expect(vault.files.has(LIST_NOTE)).toBe(false);

		await service.startListSync();
		expect(vault.files.has(LIST_NOTE)).toBe(true);
	});

	describe("settings", () => {
		it("is off by default", () => {
			expect(DEFAULT_SETTINGS.listSync.enabled).toBe(false);
		});

		it("does nothing while list sync is off", async () => {
			vault.add(MISTBORN_NOTE, bookNote(369692));
			await service.startListSync();
			const before = listNote();

			settings.listSync.enabled = false;
			await service.startListSync();
			await service.syncAfterLibrarySync();
			service.onVaultChange(vault.remove(MISTBORN_NOTE));
			await flushVaultChange();

			expect(plugin.hardcoverAPI.fetchListsByOwner).toHaveBeenCalledTimes(1);
			expect(listNote()).toBe(before);
		});

		it("syncs all of your own lists", async () => {
			settings.listSync.scope = "all";
			await service.startListSync();

			expect(plugin.hardcoverAPI.fetchListsByOwner).not.toHaveBeenCalled();
			expect(vault.files.has(LIST_NOTE)).toBe(true);
			expect(vault.files.has(PRIVATE_LIST_NOTE)).toBe(true);
		});

		it("syncs only your public lists", async () => {
			settings.listSync.scope = "public";
			await service.startListSync();

			expect(vault.files.has(LIST_NOTE)).toBe(true);
			expect(vault.files.has(PRIVATE_LIST_NOTE)).toBe(false);
		});

		it("syncs only your private lists", async () => {
			settings.listSync.scope = "private";
			await service.startListSync();

			expect(vault.files.has(LIST_NOTE)).toBe(false);
			expect(vault.files.has(PRIVATE_LIST_NOTE)).toBe(true);
		});

		it("syncs your own lists after a library sync even without list URLs", async () => {
			settings.listSync.scope = "all";
			settings.listSync.sources = [];
			await service.syncAfterLibrarySync();

			expect(plugin.hardcoverAPI.fetchMyLists).toHaveBeenCalledTimes(1);
		});
	});

	describe("note names", () => {
		it("gives two lists with the same file name separate notes", async () => {
			const twin = { ...cosmere, id: 9, name: "Sanderson Cosmere Reading Order?" };
			plugin.hardcoverAPI.fetchListsByOwner.mockResolvedValue([cosmere, twin]);

			await service.startListSync();
			await service.startListSync();

			const twinNote = "HardcoverLists/@jadon/Sanderson Cosmere Reading Order (9).md";
			expect(vault.filesIn("HardcoverLists")).toHaveLength(2);
			expect(listNote()).toContain("hardcoverListId: 382114");
			expect(vault.content(twinNote)).toContain("hardcoverListId: 9");
		});

		it("never overwrites a note the user wrote at the same path", async () => {
			vault.add(LIST_NOTE, "My own notes about this list\n");

			await service.startListSync();

			expect(listNote()).toBe("My own notes about this list\n");
			expect(
				vault.content("HardcoverLists/@jadon/Sanderson Cosmere Reading Order (382114).md"),
			).toContain("hardcoverListId: 382114");
		});

		it("matches an existing file name without case", async () => {
			const lowerCaseNote = "HardcoverLists/@jadon/sanderson cosmere reading order.md";
			vault.add(lowerCaseNote, "mine\n");

			await service.startListSync();

			expect(vault.content(lowerCaseNote)).toBe("mine\n");
			expect(vault.filesIn("HardcoverLists")).toHaveLength(2);
		});
	});

	it("syncs only public lists for a profile entry, even your own", async () => {
		settings.listSync.sources = ["@jadon"];
		plugin.hardcoverAPI.fetchListsByOwner.mockResolvedValue([cosmere, privateList]);

		await service.startListSync();

		expect(vault.files.has(LIST_NOTE)).toBe(true);
		expect(vault.files.has(PRIVATE_LIST_NOTE)).toBe(false);
	});

	it("keeps rebuilding list notes after a failed sync", async () => {
		jest.spyOn(console, "error").mockImplementation(() => {});
		vault.add(MISTBORN_NOTE, bookNote(369692));
		await service.startListSync();

		plugin.hardcoverAPI.fetchListsByOwner.mockRejectedValueOnce(new Error("offline"));
		await service.syncAfterLibrarySync();

		service.onVaultChange(vault.remove(MISTBORN_NOTE));
		await flushVaultChange();

		expect(listNote()).not.toContain("[[");
	});
});
