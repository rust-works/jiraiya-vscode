import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Mapped, toPlace, toSource } from "../../src/wysiwyg/cursor";
import { parseMessage } from "../../src/wysiwyg/messages";

// "# Hi\n\n- a **bold** b\n\n:::panel{type=info}\n:::\n"
const mapped: Mapped = {
  adf: {
    type: "doc",
    content: [
      { type: "heading", content: [{ type: "text", text: "Hi" }] },
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [
              {
                type: "paragraph",
                content: [
                  { type: "text", text: "a " },
                  { type: "text", text: "bold", marks: [{ type: "strong" }] },
                  { type: "text", text: " b" },
                ],
              },
            ],
          },
        ],
      },
      { type: "panel" },
    ],
  },
  sourceMap: [
    { startLine: 1, endLine: 1 },
    { startLine: 3, endLine: 3 },
    { startLine: 5, endLine: 6 },
  ],
  textMap: [
    { path: [0, 0], offset: 0, line: 1, column: 3, length: 2 },
    { path: [1, 0, 0, 0], offset: 0, line: 3, column: 3, length: 2 },
    { path: [1, 0, 0, 1], offset: 0, line: 3, column: 7, length: 4 },
    { path: [1, 0, 0, 2], offset: 0, line: 3, column: 13, length: 2 },
  ],
};

test("a place in the text is found in the block that holds it, and back", () => {
  // Between "bo" and "ld".
  assert.deepEqual(toPlace(mapped, 3, 9), { block: [1, 0, 0], offset: 4 });
  assert.deepEqual(toSource(mapped, { block: [1, 0, 0], offset: 4 }), { line: 3, column: 9 });
});

test("a cursor in syntax goes to the nearest text of its block", () => {
  assert.deepEqual(toPlace(mapped, 3, 1), { block: [1, 0, 0], offset: 0 });
  assert.deepEqual(toPlace(mapped, 1, 1), { block: [0], offset: 0 });
});

test("a block with no text is gone to as a whole", () => {
  assert.deepEqual(toPlace(mapped, 6, 1), { block: [2], offset: 0 });
  assert.deepEqual(toSource(mapped, { block: [2], offset: 0 }), { line: 5, column: 1 });
});

test("a line between blocks goes to the nearest text", () => {
  assert.deepEqual(toPlace(mapped, 2, 1), { block: [0], offset: 2 });
});

test("a cursor message must name a place", () => {
  const good = { type: "cursor", revision: 1, block: [0, 2], offset: 3 };
  assert.deepEqual(parseMessage(good), good);
  for (const bad of [{ ...good, block: [-1] }, { ...good, block: "0" }, { ...good, offset: 1.5 }]) {
    assert.equal(parseMessage(bad), undefined);
  }
});
