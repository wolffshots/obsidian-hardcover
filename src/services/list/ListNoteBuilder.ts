import {
	CONTENT_DELIMITER,
	HARDCOVER_AUTHORS_ROUTE,
	HARDCOVER_BOOKS_ROUTE,
	HARDCOVER_URL,
} from "src/config/constants";
import { HardcoverList, HardcoverListBook } from "src/types";
import { extractAuthorEntries } from "src/services/metadata/MetadataHelpers";
import { FileUtils } from "src/utils/FileUtils";

// returns the link text of the synced book note for a Hardcover book id, or null when the vault has no note for it
export type BookNoteResolver = (bookId: number) => string | null;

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

// characters that would break the alias of a wikilink
function sanitizeWikilinkAlias(text: string): string {
	return text.replace(/[|[\]]/g, " ").replace(/\s+/g, " ").trim();
}

export function buildListEntry(
	listBook: HardcoverListBook,
	resolveBookNote: BookNoteResolver,
	fileUtils: FileUtils,
): string | null {
	const book = listBook.book;
	if (!book) return null;

	const title = fileUtils.normalizeText(book.title);
	const noteLinktext = resolveBookNote(book.id);
	let entry = noteLinktext
		? `[[${noteLinktext}|${sanitizeWikilinkAlias(title)}]]`
		: fileUtils.escapeMarkdownCharacters(title);

	if (book.slug) {
		entry += ` ([Hardcover](${HARDCOVER_URL}/${HARDCOVER_BOOKS_ROUTE}/${book.slug}))`;
	}

	const authors = extractAuthorEntries(book.cached_contributors ?? []).map(
		(author) => {
			const name = fileUtils.escapeMarkdownCharacters(author.name);
			return author.slug
				? `[${name}](${HARDCOVER_URL}/${HARDCOVER_AUTHORS_ROUTE}/${author.slug})`
				: name;
		},
	);
	if (authors.length > 0) {
		entry += ` by ${authors.join(", ")}`;
	}
	if (book.release_year) {
		entry += ` (${book.release_year})`;
	}

	return entry;
}

export function buildListBody(
	list: HardcoverList,
	listBooks: HardcoverListBook[],
	resolveBookNote: BookNoteResolver,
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
		.map((listBook) => buildListEntry(listBook, resolveBookNote, fileUtils))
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
