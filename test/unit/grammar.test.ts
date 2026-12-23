import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import * as oniguruma from "vscode-oniguruma";
import * as textmate from "vscode-textmate";

const ROOT = join(__dirname, "../../..");
let grammar: textmate.IGrammar;

before(async () => {
  const wasm = readFileSync(require.resolve("vscode-oniguruma/release/onig.wasm"));
  await oniguruma.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  const injection = JSON.parse(
    readFileSync(join(ROOT, "syntaxes/jfm.injection.tmLanguage.json"), "utf8"),
  );
  // Stands in for VS Code's Markdown grammar: only what the injection must skip.
  const markdown = {
    scopeName: "text.html.markdown",
    patterns: [
      { begin: "^```", end: "^```", name: "markup.fenced_code.block.markdown" },
      { match: "`[^`]*`", name: "markup.inline.raw.string.markdown" },
    ],
  };
  const registry = new textmate.Registry({
    onigLib: Promise.resolve({
      createOnigScanner: (s) => new oniguruma.OnigScanner(s),
      createOnigString: (s) => new oniguruma.OnigString(s),
    }),
    loadGrammar: async (scope) => (scope === markdown.scopeName ? markdown : injection),
    getInjections: (scope) => (scope === markdown.scopeName ? [injection.scopeName] : undefined),
  });
  grammar = (await registry.loadGrammar(markdown.scopeName))!;
});

/** The text of every token carrying a scope that starts with `scope`. */
function scoped(source: string, scope: string): string[] {
  let state = textmate.INITIAL;
  const found: string[] = [];
  for (const line of source.split("\n")) {
    const result = grammar.tokenizeLine(line, state);
    state = result.ruleStack;
    for (const t of result.tokens) {
      if (t.scopes.some((s) => s.startsWith(scope))) {
        found.push(line.slice(t.startIndex, t.endIndex));
      }
    }
  }
  return found;
}

const names = (source: string) => scoped(source, "entity.name.tag.jfm");

test("marks container, leaf and inline directive names", () => {
  assert.deepEqual(names(":::panel{type=info}\nx\n:::"), ["panel"]);
  assert.deepEqual(names("::card[https://example.com]{layout=wide}"), ["card"]);
  assert.deepEqual(names("is :status[A [b]]{color=blue} now"), ["status"]);
});

test("marks attributes, including a brace inside a quoted value", () => {
  const source = `:::extension{type=a params='{"k":"}"}'}`;
  assert.deepEqual(scoped(source, "entity.other.attribute-name.jfm"), ["type", "params"]);
  assert.deepEqual(scoped("[u]{underline}", "entity.other.attribute-name.jfm"), ["underline"]);
  assert.deepEqual(scoped("{align=center}", "entity.other.attribute-name.jfm"), ["align"]);
});

test("marks emoji and decisions", () => {
  assert.deepEqual(scoped("Nice :smile:!", "constant.language.emoji.jfm"), ["smile"]);
  assert.deepEqual(scoped("- <> Use it", "keyword.control.decision.jfm"), ["<>"]);
});

test("marks the attributes of an emoji, also right after a word", () => {
  for (const source of [
    ':rocket:{shortName=":rocket:" id="1f680"}',
    'Hello:smile:{shortName=":smile:"}',
  ]) {
    assert.deepEqual(scoped(source, "entity.other.attribute-name.jfm")[0], "shortName", source);
  }
});

test("leaves text that only looks like syntax", () => {
  for (const source of [
    "std::string::String and 10:30:45",
    "\\:::nope",
    "`:status[x]`",
    "```\n:::panel\n```",
  ]) {
    assert.deepEqual(names(source), [], source);
    assert.deepEqual(scoped(source, "constant.language.emoji.jfm"), [], source);
  }
});
