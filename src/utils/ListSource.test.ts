import { parseListSource, parseListSources } from "./ListSource";

describe("parseListSource", () => {
	it("parses a full list URL", () => {
		expect(
			parseListSource(
				"https://hardcover.app/@jadon/lists/sanderson-cosmere-reading-order",
			),
		).toEqual({ username: "jadon", slug: "sanderson-cosmere-reading-order" });
	});

	it("parses a list URL without the scheme and with a trailing slash", () => {
		expect(parseListSource("hardcover.app/@jadon/lists/owned/")).toEqual({
			username: "jadon",
			slug: "owned",
		});
	});

	it("ignores a query string or fragment", () => {
		expect(
			parseListSource("https://hardcover.app/@jadon/lists/owned?tab=books"),
		).toEqual({ username: "jadon", slug: "owned" });
	});

	it("parses a short list path", () => {
		expect(parseListSource("@jadon/lists/owned")).toEqual({
			username: "jadon",
			slug: "owned",
		});
	});

	it("parses a profile as all of the user's lists", () => {
		expect(parseListSource("@jadon")).toEqual({ username: "jadon" });
		expect(parseListSource("https://hardcover.app/@jadon")).toEqual({
			username: "jadon",
		});
		expect(parseListSource("https://hardcover.app/@jadon/lists")).toEqual({
			username: "jadon",
		});
	});

	it("rejects input that is not a list or profile", () => {
		expect(parseListSource("")).toBeNull();
		expect(parseListSource("jadon")).toBeNull();
		expect(parseListSource("https://hardcover.app/books/mistborn")).toBeNull();
		expect(parseListSource("https://example.com/@jadon/lists/x")).toBeNull();
	});
});

describe("parseListSources", () => {
	it("skips blank lines, removes duplicates and reports invalid entries", () => {
		const result = parseListSources([
			"@jadon/lists/owned",
			"",
			"  https://hardcover.app/@jadon/lists/owned  ",
			"not a list",
			"@jadon",
		]);

		expect(result.sources).toEqual([
			{ username: "jadon", slug: "owned" },
			{ username: "jadon" },
		]);
		expect(result.invalid).toEqual(["not a list"]);
	});
});
