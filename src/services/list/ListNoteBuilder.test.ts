import { CONTENT_DELIMITER } from "src/config/constants";
import { HardcoverList, HardcoverListBook } from "src/types";
import { FileUtils } from "src/utils/FileUtils";
import {
	buildListBody,
	buildListFrontmatter,
	getListUrl,
	mergeWithUserContent,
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
				{ author: { name: "Brandon Sanderson" }, contribution: null },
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
				{ author: { name: "Brandon Sanderson" }, contribution: null },
				{ author: { name: "Howard Lyon" }, contribution: "Illustrator" },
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

		expect(body).toContain("# Sanderson Cosmere Reading Order");
		expect(body).toContain(
			"1. [Mistborn: The Final Empire](https://hardcover.app/books/mistborn) by Brandon Sanderson (2006)",
		);
		// illustrators are not authors
		expect(body).toContain(
			"2. [Tress of the Emerald Sea](https://hardcover.app/books/tress-of-the-emerald-sea) by Brandon Sanderson (2023)",
		);
		// missing books are skipped and numbering stays continuous
		expect(body).toContain("3. Untitled \\[Book\\] \\#6");
		expect(body.endsWith(CONTENT_DELIMITER)).toBe(true);
	});

	it("writes an unranked list as a bullet list", () => {
		const body = buildListBody(
			{ ...list, ranked: false },
			listBooks.slice(0, 1),
			noLinks,
			fileUtils,
		);
		expect(body).toContain("- [Mistborn: The Final Empire]");
		expect(body).not.toContain("1. ");
	});

	it("uses the link resolver for books that have a note", () => {
		const body = buildListBody(
			list,
			listBooks.slice(0, 2),
			(bookId, title) =>
				bookId === 369692 ? `[[Mistborn (2006)|${title}]]` : null,
			fileUtils,
		);
		expect(body).toContain(
			"1. [[Mistborn (2006)|Mistborn: The Final Empire]] by Brandon Sanderson (2006)",
		);
		expect(body).toContain("2. [Tress of the Emerald Sea](");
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
});
