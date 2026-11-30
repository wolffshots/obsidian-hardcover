import { CONTENT_DELIMITER } from "src/config/constants";
import { HardcoverList, HardcoverListBook } from "src/types";
import { FileUtils } from "src/utils/FileUtils";
import {
	buildListBody,
	buildListFrontmatter,
	composeListNote,
	getListUrl,
	mergeWithUserContent,
	readFrontmatterNumber,
	selectListsByScope,
} from "./ListNoteBuilder";

jest.mock("obsidian", () => ({
	normalizePath: (p: string) => p,
}));

const fileUtils = new FileUtils();

const list: HardcoverList = {
	id: 382114,
	name: "Sanderson Cosmere Reading Order",
	slug: "sanderson-cosmere-reading-order",
	description: "",
	ranked: true,
	books_count: 3,
	privacy_setting_id: 1,
	user: { username: "jadon" },
};

const listBooks: HardcoverListBook[] = [
	{
		position: 0,
		book: {
			id: 369692,
			title: "Mistborn: The Final Empire",
			slug: "mistborn",
			release_year: 2006,
			cached_contributors: [
				{
					author: { name: "Brandon Sanderson", slug: "brandon-sanderson" },
					contribution: null,
				},
			],
		},
	},
	{
		position: 1,
		book: {
			id: 602482,
			title: "Tress of the Emerald Sea",
			slug: "tress-of-the-emerald-sea",
			release_year: 2023,
			cached_contributors: [
				{
					author: { name: "Brandon Sanderson", slug: "brandon-sanderson" },
					contribution: null,
				},
				{
					author: { name: "Howard Lyon", slug: "howard-lyon" },
					contribution: "Illustrator",
				},
			],
		},
	},
	{ position: 2, book: null },
	{
		position: 3,
		book: {
			id: 1,
			title: "Untitled [Book] #6",
			slug: null,
			release_year: null,
		},
	},
] as HardcoverListBook[];

const noLinks = () => null;

describe("ListNoteBuilder", () => {
	it("builds the list URL", () => {
		expect(getListUrl(list)).toBe(
			"https://hardcover.app/@jadon/lists/sanderson-cosmere-reading-order",
		);
	});

	it("builds the frontmatter", () => {
		expect(buildListFrontmatter(list)).toEqual({
			hardcoverListId: 382114,
			owner: "jadon",
			url: "https://hardcover.app/@jadon/lists/sanderson-cosmere-reading-order",
			ranked: true,
			booksCount: 3,
		});
	});

	it("writes a ranked list as a numbered list in API order", () => {
		const body = buildListBody(list, listBooks, noLinks, fileUtils);
		const sanderson =
			"[Brandon Sanderson](https://hardcover.app/authors/brandon-sanderson)";

		expect(body).toContain("# Sanderson Cosmere Reading Order");
		expect(body).toContain(
			`1. Mistborn: The Final Empire ([Hardcover](https://hardcover.app/books/mistborn)) by ${sanderson} (2006)`,
		);
		// illustrators are not authors
		expect(body).toContain(
			`2. Tress of the Emerald Sea ([Hardcover](https://hardcover.app/books/tress-of-the-emerald-sea)) by ${sanderson} (2023)`,
		);
		// missing books are skipped, numbering stays continuous, and a book without a slug has no Hardcover link
		expect(body).toMatch(/\n3\. Untitled \\\[Book\\\] \\#6\n/);
		expect(body.endsWith(CONTENT_DELIMITER)).toBe(true);
	});

	it("writes an unranked list as a bullet list", () => {
		const body = buildListBody(
			{ ...list, ranked: false },
			listBooks.slice(0, 1),
			noLinks,
			fileUtils,
		);
		expect(body).toContain("- Mistborn: The Final Empire ([Hardcover]");
		expect(body).not.toContain("1. ");
	});

	it("writes a wikilink for books that have a note and keeps the Hardcover link", () => {
		const body = buildListBody(
			list,
			listBooks.slice(0, 2),
			(bookId) =>
				bookId === 369692
					? { linktext: "HardcoverBooks/Mistborn (2006)", path: "HardcoverBooks/Mistborn (2006).md" }
					: null,
			fileUtils,
		);
		expect(body).toContain(
			"1. [[HardcoverBooks/Mistborn (2006)|Mistborn: The Final Empire]] ([Hardcover](https://hardcover.app/books/mistborn)) by",
		);
		expect(body).toContain("2. Tress of the Emerald Sea ([Hardcover](");
	});

	it("removes characters that break a wikilink alias", () => {
		const body = buildListBody(
			list,
			[{ position: 0, book: { id: 5, title: "A | B [C]", slug: "a-b-c", release_year: null } }],
			() => ({ linktext: "A B C", path: "A B C.md" }),
			fileUtils,
		);
		expect(body).toContain("1. [[A B C|A B C]] ([Hardcover](");
	});

	it("uses an encoded markdown link when the note name would break a wikilink", () => {
		const body = buildListBody(
			list,
			[{ position: 0, book: { id: 7, title: "Leviathan Wakes", slug: "lw", release_year: null } }],
			() => ({ linktext: "Books/Expanse #1", path: "Books/Expanse #1.md" }),
			fileUtils,
		);
		expect(body).toContain("1. [Leviathan Wakes](Books/Expanse%20%231.md) ([Hardcover](");
		expect(body).not.toContain("[[");
	});

	it("writes an author without a slug as plain text", () => {
		const body = buildListBody(
			list,
			[
				{
					position: 0,
					book: {
						id: 6,
						title: "Book",
						slug: "book",
						release_year: null,
						cached_contributors: [{ author: { name: "Some_Author" }, contribution: null }],
					},
				},
			],
			noLinks,
			fileUtils,
		);
		expect(body).toContain("by Some\\_Author");
	});

	it("includes the description when there is one", () => {
		const body = buildListBody(
			{ ...list, description: "Publication order." },
			[],
			noLinks,
			fileUtils,
		);
		expect(body).toContain("Publication order.");
	});

	describe("mergeWithUserContent", () => {
		it("keeps the content below the delimiter", () => {
			const existing = `---\nhardcoverListId: 1\n---\n# Old\n\n1. Old book\n\n${CONTENT_DELIMITER}\n\nMy notes`;
			expect(mergeWithUserContent(`# New\n\n${CONTENT_DELIMITER}`, existing)).toBe(
				`# New\n\n${CONTENT_DELIMITER}\n\nMy notes`,
			);
		});

		it("replaces the note when there is no delimiter", () => {
			expect(mergeWithUserContent(`# New\n\n${CONTENT_DELIMITER}`, "# Old")).toBe(
				`# New\n\n${CONTENT_DELIMITER}\n`,
			);
		});
	});

	describe("readFrontmatterNumber", () => {
		it("reads a number from the frontmatter", () => {
			const content = "---\ntitle: x\nhardcoverBookId: 369692\n---\n# Body";
			expect(readFrontmatterNumber(content, "hardcoverBookId")).toBe(369692);
		});

		it("reads a quoted number", () => {
			expect(readFrontmatterNumber("---\nhardcoverBookId: \"12\"\n---\n", "hardcoverBookId")).toBe(12);
		});

		it("ignores the body, other keys and notes without frontmatter", () => {
			expect(readFrontmatterNumber("# Body\nhardcoverBookId: 1", "hardcoverBookId")).toBeNull();
			expect(readFrontmatterNumber("---\nhardcoverBookIds: 1\n---\n", "hardcoverBookId")).toBeNull();
			expect(readFrontmatterNumber("---\ntitle: x\n---\nhardcoverBookId: 1", "hardcoverBookId")).toBeNull();
		});
	});

	describe("composeListNote", () => {
		it("returns the new body for a new note", () => {
			expect(composeListNote(null, "# New")).toBe("# New\n");
		});

		it("keeps the frontmatter block and the user content", () => {
			const existing = `---\nhardcoverListId: 1\nmine: yes\n---\n# Old\n${CONTENT_DELIMITER}\nnotes`;
			expect(composeListNote(existing, `# New\n${CONTENT_DELIMITER}`)).toBe(
				`---\nhardcoverListId: 1\nmine: yes\n---\n# New\n${CONTENT_DELIMITER}\nnotes`,
			);
		});

		it("handles a note that is only frontmatter", () => {
			expect(composeListNote("---\na: 1\n---", "# New")).toBe("---\na: 1\n---\n# New\n");
		});
	});

	describe("selectListsByScope", () => {
		const lists = [1, 2, 3].map((privacy) => ({
			...list,
			id: privacy,
			privacy_setting_id: privacy,
		}));
		const ids = (selected: HardcoverList[]) => selected.map((l) => l.id);

		it("keeps every list for all and specific", () => {
			expect(ids(selectListsByScope(lists, "all"))).toEqual([1, 2, 3]);
			expect(ids(selectListsByScope(lists, "specific"))).toEqual([1, 2, 3]);
		});

		it("keeps only public lists", () => {
			expect(ids(selectListsByScope(lists, "public"))).toEqual([1]);
		});

		it("treats followers-only lists as private", () => {
			expect(ids(selectListsByScope(lists, "private"))).toEqual([2, 3]);
		});
	});
});
