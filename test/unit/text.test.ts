import { spawnSync } from "node:child_process";
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { runToAdf } from "../../src/convert";
import { inCodeOrFrontmatter, inserts, setPrefix, slashAt, toggleWrap } from "../../src/text/inserts";

const jiraiya = process.env.JFM_TEST_JIRAIYA ?? "jiraiya";
const skip = spawnSync(jiraiya, ["--version"]).status === 0 ? false : "there is no jiraiya";

/** A snippet as it is inserted, with nothing filled in by hand. */
const filled = (snippet: string) =>
  snippet.replace(/\$\{\d\|([^,|]*)[^}]*\|\}/g, "$1").replace(/\$\{\d:([^}]*)\}/g, "$1").replace(/\$\d/g, "");

test("every snippet is JFM that passes validation", { skip }, async () => {
  for (const { title, snippet } of inserts("2026-12-31")) {
    const run = await runToAdf(jiraiya, `${filled(snippet)}\n`, new AbortController().signal, { validate: true });
    assert.equal(run.exitCode, 0, `${title}: ${run.stderr}`);
    assert.doesNotMatch(run.stderr, /warning/i, title);
  }
});

test("the menu opens on a slash that starts a word", () => {
  assert.equal(slashAt("/"), 0);
  assert.equal(slashAt("text /pan"), 5);
  assert.equal(slashAt("/info pan"), 0);
  for (const line of ["and/or", "https://", "/usr/bin", "a / ", "//"]) assert.equal(slashAt(line), undefined, line);
});

test("nothing is inserted in frontmatter or code", () => {
  assert.ok(inCodeOrFrontmatter(["---", "type: jira"]));
  assert.ok(inCodeOrFrontmatter(["````", "```"]));
  assert.ok(!inCodeOrFrontmatter(["---", "type: jira", "---", "```", "x", "```"]));
});

test("formatting is put on and taken off", () => {
  assert.equal(toggleWrap("a", "**", "**"), "**a**");
  assert.equal(toggleWrap("**a**", "**", "**"), "a");
  assert.equal(toggleWrap("**a**", "*", "*"), "***a***");
  assert.equal(toggleWrap("[a]{underline}", "[", "]{underline}"), "a");
  assert.deepEqual(setPrefix(["## a"], 3), ["### a"]);
  assert.deepEqual(setPrefix(["### a"], 3), ["a"]);
  assert.deepEqual(setPrefix(["## a"], 0), ["a"]);
  assert.deepEqual(setPrefix(["a", "", "- b"], "ordered"), ["1. a", "", "2. b"]);
  assert.deepEqual(setPrefix(["- a", "- b"], "bullet"), ["a", "b"]);
});
