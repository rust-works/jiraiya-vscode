import { strict as assert } from "node:assert";
import { test } from "node:test";
import { pageTitle } from "../../src/title";

const title = (line: string) => pageTitle(`---\ntype: confluence\n${line}\n---\n# Body\n`).title;

test("reads the title as YAML writes it", () => {
  assert.equal(title("title: Plain title # comment"), "Plain title");
  assert.equal(title("title: C# notes"), "C# notes");
  assert.equal(title('title: "A \\"quoted\\": title"'), 'A "quoted": title');
  assert.equal(title("title: 'It''s here' # comment"), "It's here");
  assert.equal(title("title: >-\n  Folded\n  title\nversion: 1"), "Folded title");
  assert.equal(title("title:"), undefined);
});

test("shows an issue's key and summary", () => {
  assert.deepEqual(pageTitle("---\ntype: jira\nkey: A-1\nsummary: Fix it\n---\n"), {
    title: "Fix it",
    subtitle: "A-1",
  });
});

test("takes no title from other Markdown", () => {
  assert.deepEqual(pageTitle("---\ntitle: A blog\n---\n"), {});
  assert.deepEqual(pageTitle("title: x\n"), {});
});
