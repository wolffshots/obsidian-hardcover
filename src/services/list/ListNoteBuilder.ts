import { CONTENT_DELIMITER, HARDCOVER_BOOKS_ROUTE, HARDCOVER_URL } from "src/config/constants";
import { HardcoverList, HardcoverListBook } from "src/types";
import { extractAuthors } from "src/services/metadata/MetadataHelpers";
import { FileUtils } from "src/utils/FileUtils";

// returns a link to the book note for a Hardcover book id, or null when the book has no note
export type BookLinkResolver = (bookId: number, title: string) => string | null;

export function getListUrl(list: HardcoverList): string {
	return `${HARDCOVER_URL}/@${list.user.username}/lists/${list.slug}`;
}

export function buildListFrontmatter(
	list: HardcoverList,
): Record<string, unknown> {
	return {
		hardcoverListId: list.id,
		owner: list.user.username,
		url: getListUrl(list),
		ranked: list.ranked,
		booksCount: list.books_count,
	};
}

export function buildListEntry(
	listBook: HardcoverListBook,
	resolveBookLink: BookLinkResolver,
	fileUtils: FileUtils,
): string | null {
	const book = listBook.book;
	if (!book) return null;

	const title = fileUtils.normalizeText(book.title);
	let entry =
		resolveBookLink(book.id, title) ??
		(book.slug
			? `[${fileUtils.escapeMarkdownCharacters(title)}](${HARDCOVER_URL}/${HARDCOVER_BOOKS_ROUTE}/${book.slug})`
			: fileUtils.escapeMarkdownCharacters(title));

	const authors = extractAuthors(book.cached_contributors ?? []);
	if (authors.length > 0) {
		entry += ` by ${fileUtils.escapeMarkdownCharacters(authors.join(", "))}`;
	}
	if (book.release_year) {
		entry += ` (${book.release_year})`;
	}

	return entry;
}

export function buildListBody(
	list: HardcoverList,
	listBooks: HardcoverListBook[],
	resolveBookLink: BookLinkResolver,
	fileUtils: FileUtils,
): string {
	const lines: string[] = [`# ${list.name}`, ""];

	const description = list.description?.trim();
	if (description) {
		lines.push(description, "");
	}

	lines.push(
		`List by [@${list.user.username}](${HARDCOVER_URL}/@${list.user.username}) on [Hardcover](${getListUrl(list)})`,
		"",
	);

	const entries = listBooks
		.map((listBook) => buildListEntry(listBook, resolveBookLink, fileUtils))
		.filter((entry): entry is string => entry !== null);

	entries.forEach((entry, index) => {
		lines.push(list.ranked ? `${index + 1}. ${entry}` : `- ${entry}`);
	});

	lines.push("", CONTENT_DELIMITER);
	return lines.join("\n");
}

// keeps the text the user wrote below the delimiter in an earlier version of the note
export function mergeWithUserContent(
	newBody: string,
	existingBody: string,
): string {
	const delimiterIndex = existingBody.indexOf(CONTENT_DELIMITER);
	if (delimiterIndex === -1) {
		return newBody + "\n";
	}

	const userContent = existingBody.substring(
		delimiterIndex + CONTENT_DELIMITER.length,
	);
	return newBody + userContent;
}
