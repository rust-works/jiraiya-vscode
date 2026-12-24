// Renders every pair of nodes, mark and attribute value that JFM has. The
// documents are in test/fixtures/coverage.json: see test/coverage/generate.ts.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { AdfNode, renderAdf } from "../../src/render";
import { Case, document, markCases, pairs, resetWords, Schema, triples } from "../coverage/build";
import { variants } from "../coverage/variants";
import { adfOutline, htmlOutline, parse, seenText, wordsOf } from "../coverage/html";

interface Fixture {
  schema: Schema;
  pairs: Case[];
  marks: Case[];
  variants: Case[];
  examples: (Case & { jfm: string })[];
}
const fixture: Fixture = JSON.parse(
  readFileSync(resolve(__dirname, "../../../test/fixtures/coverage.json"), "utf8"),
);
const { schema } = fixture;

/** Checks that the preview shows the document's nodes, nested as they are in it. */
async function check(name: string, adf: AdfNode): Promise<string> {
  const html = renderAdf(adf);
  try {
    const nodes = await parse(html);
    assert.deepEqual(htmlOutline(nodes), adfOutline(adf));
    // Everything but a tooltip, which most readers do not see.
    const seen = seenText(nodes);
    for (const word of wordsOf(adf)) assert.ok(new RegExp(`\\b${word}\\b`).test(seen), `${word} is not shown`);
    if (!JSON.stringify(adf).includes('"unknownNode"')) assert.doesNotMatch(html, /Unsupported|Unknown/);
  } catch (error) {
    (error as Error).message = `${name}: ${(error as Error).message}\n${html}`;
    throw error;
  }
  return html;
}

async function checkAll(cases: Iterable<Case>): Promise<void> {
  const failures: string[] = [];
  let count = 0;
  for (const { name, adf } of cases) {
    count++;
    await check(name, adf).catch((error: Error) => failures.push(error.message));
  }
  assert.ok(count > 0);
  assert.equal(failures.length, 0, `${failures.length} of ${count} fail:\n\n${failures.join("\n\n")}`);
}

test("the fixture holds every pair and mark of the schema", () => {
  resetWords();
  const names = (cases: Case[]) => cases.map((c) => c.name);
  assert.deepEqual(names(fixture.pairs), names(pairs(schema)));
  assert.deepEqual(names(fixture.marks), names(markCases(schema)));
});

test("shows every node in every node that may hold it", () => checkAll(fixture.pairs));

test("shows every mark, and every two marks, where they are allowed", () => checkAll(fixture.marks));

test("shows every attribute value", async () => {
  resetWords();
  const expected = variants();
  assert.deepEqual(fixture.variants.map((v) => v.name), expected.map((v) => v.name));
  await checkAll(fixture.variants);
  const missing = fixture.variants.flatMap(({ adf }, i) => {
    const html = renderAdf(adf);
    const { name, shows } = expected[i];
    return shows.filter((s) => !html.includes(s)).map((s) => `${name}: no ${s} in ${html}`);
  });
  assert.equal(missing.length, 0, missing.join("\n\n"));
});

test("shows every example of the specification", () => checkAll(fixture.examples));

test("shows every nesting of three nodes", async () => {
  await checkAll(
    (function* () {
      for (const path of triples(schema)) yield { name: path.join(">"), adf: document(path) };
    })(),
  );
});
