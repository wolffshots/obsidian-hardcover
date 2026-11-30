import {
	CONTENT_DELIMITER,
	HARDCOVER_AUTHORS_ROUTE,
	HARDCOVER_BOOKS_ROUTE,
	HARDCOVER_URL,
} from "src/config/constants";
import { HardcoverList, HardcoverListBook, ListSyncScope } from "src/types";
import { extractAuthorEntries } from "src/services/metadata/MetadataHelpers";
import { FileUtils } from "src/utils/FileUtils";

export interface BookNoteLink {
	// link text for a wikilink, as Obsidian builds it
	linktext: string;
	// vault path of the book note
	path: string;
}

// returns the synced book note for a Hardcover book id, or null when the vault has no note for it
export type BookNoteResolver = (bookId: number) => BookNoteLink | null;

// characters that Obsidian reads as heading, block or alias separators inside a wikilink target
const UNSAFE_WIKILINK_TARGET = /[#^|[\]]/;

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
	const note = resolveBookNote(book.id);
	let entry: string;
	if (!note) {
		entry = fileUtils.escapeMarkdownCharacters(title);
	} else if (UNSAFE_WIKILINK_TARGET.test(note.linktext)) {
		// a wikilink to this filename would not resolve, so use a markdown link with an encoded path
		entry = `[${fileUtils.escapeMarkdownCharacters(title)}](${encodeURI(note.path).replace(/#/g, "%23")})`;
	} else {
		entry = `[[${note.linktext}|${sanitizeWikilinkAlias(title)}]]`;
	}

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

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

// reads a numeric frontmatter property straight from the file content.
// Obsidian fills its metadata cache asynchronously, so a note created a moment ago may have no cached frontmatter yet
export function readFrontmatterNumber(
	content: string,
	key: string,
): number | null {
	const frontmatter = content.match(FRONTMATTER_PATTERN)?.[1];
	if (frontmatter === undefined) return null;

	const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const value = frontmatter.match(
		new RegExp(`^${escapedKey}:[ \\t]*["']?(\\d+)["']?[ \\t]*$`, "m"),
	)?.[1];
	return value === undefined ? null : Number(value);
}

// builds the new content of a list note: the existing frontmatter block is kept as is,
// the generated body is replaced and the user content below the delimiter is kept
export function composeListNote(
	existingContent: string | null,
	newBody: string,
): string {
	if (existingContent === null) {
		return newBody + "\n";
	}

	const frontmatterBlock = existingContent.match(FRONTMATTER_PATTERN)?.[0] ?? "";
	const existingBody = existingContent.slice(frontmatterBlock.length);
	const separator =
		frontmatterBlock && !frontmatterBlock.endsWith("\n") ? "\n" : "";
	return (
		frontmatterBlock + separator + mergeWithUserContent(newBody, existingBody)
	);
}

export const PUBLIC_PRIVACY_SETTING_ID = 1;

// filters your own lists by the privacy that the list sync scope asks for
export function selectListsByScope(
	lists: HardcoverList[],
	scope: ListSyncScope,
): HardcoverList[] {
	switch (scope) {
		case "public":
			return lists.filter(
				(list) => list.privacy_setting_id === PUBLIC_PRIVACY_SETTING_ID,
			);
		case "private":
			// followers-only lists are not public, so they count as private
			return lists.filter(
				(list) => list.privacy_setting_id !== PUBLIC_PRIVACY_SETTING_ID,
			);
		default:
			return lists;
	}
}
