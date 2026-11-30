export interface ListSource {
	username: string;
	// when missing, the source means every list the user owns
	slug?: string;
}

// matches "@user", "@user/lists" and "@user/lists/slug", with or without the hardcover.app prefix
const LIST_SOURCE_PATTERN =
	/^(?:https?:\/\/)?(?:www\.)?(?:hardcover\.app\/)?@([A-Za-z0-9_.-]+)(?:\/lists(?:\/([A-Za-z0-9_-]+))?)?\/?(?:[?#].*)?$/;

export function parseListSource(input: string): ListSource | null {
	const match = input.trim().match(LIST_SOURCE_PATTERN);
	if (!match) {
		return null;
	}

	const [, username, slug] = match;
	return slug ? { username, slug } : { username };
}

export function parseListSources(inputs: string[]): {
	sources: ListSource[];
	invalid: string[];
} {
	const sources: ListSource[] = [];
	const invalid: string[] = [];
	const seen = new Set<string>();

	for (const raw of inputs) {
		const input = raw.trim();
		if (!input) continue;

		const source = parseListSource(input);
		if (!source) {
			invalid.push(input);
			continue;
		}

		const key = `${source.username}/${source.slug ?? ""}`;
		if (!seen.has(key)) {
			seen.add(key);
			sources.push(source);
		}
	}

	return { sources, invalid };
}
