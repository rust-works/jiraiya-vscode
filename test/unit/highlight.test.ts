import { strict as assert } from "node:assert";
import { test } from "node:test";
import { tokens } from "../../src/highlight";
import { renderAdf } from "../../src/render";

const words = (code: string, language: string) =>
  tokens(code, language).map((t) => [t.cls, code.slice(t.from, t.to)]);

test("tokens are where the code has them, past characters HTML escapes", () => {
  const found = words('let a = "<&\'>"; // x\nlet b = 1;', "rust");
  assert.deepEqual(found[0], ["hljs-keyword", "let"]);
  assert.ok(found.some(([cls, text]) => cls === "hljs-string" && text === '"<&\'>"'));
  assert.deepEqual(found.at(-1), ["hljs-number", "1"]);
});

test("a language that is missing or unknown is not guessed", () => {
  assert.deepEqual(tokens("let a = 1;", ""), []);
  assert.deepEqual(tokens("let a = 1;", "no-such-language"), []);
});

test("the preview keeps a token that spans lines inside each line", () => {
  const html = renderAdf({
    type: "doc",
    content: [{ type: "codeBlock", attrs: { language: "rust" }, content: [{ type: "text", text: "/* <a>\nb */" }] }],
  });
  assert.ok(html.includes('<span class="line"><span class="hljs-comment">/* &lt;a&gt;</span>\n</span>'), html);
  assert.ok(html.includes('<span class="line"><span class="hljs-comment">b */</span>\n</span>'), html);
});
