import { strict as assert } from "node:assert";
import { test } from "node:test";
import { imageSource } from "../../src/render";

const local = (path: string) => `local:${path}`;

test("an image loads only from where it is allowed to", () => {
  const all = { resolveImage: local };
  assert.equal(imageSource("https://example.com/a.png", all), "https://example.com/a.png");
  assert.equal(imageSource("./a.png", all), "local:./a.png");
  assert.equal(imageSource("https://example.com/a.png", { ...all, remoteImages: false }), undefined);
  assert.equal(imageSource("./a.png", {}), undefined);
  for (const url of ["http://example.com/a.png", "file:///a.png", "/etc/a.png", "attachment:a.png", "data:image/png;base64,AA"]) {
    assert.equal(imageSource(url, all), undefined, url);
  }
});
