import { strict as assert } from "node:assert";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { LatestRunner } from "../../src/latest";

test("runs one at a time, and always once more after the last request", async () => {
  let text = "";
  let active = 0;
  const seen: string[] = [];
  const runner = new LatestRunner(async () => {
    assert.equal(++active, 1);
    const mine = text;
    await sleep(30);
    seen.push(mine);
    active--;
  });
  for (text of ["a", "ab", "abc"]) runner.request(5);
  await sleep(20); // "abc" is being converted now.
  for (text of ["abcd", "abcde"]) {
    runner.request();
    await sleep(3);
  }
  await sleep(100);
  assert.deepEqual(seen, ["abc", "abcde"]);
});

test("does nothing after it is disposed", async () => {
  let runs = 0;
  const runner = new LatestRunner(async () => void runs++);
  runner.request();
  runner.dispose();
  runner.request();
  await sleep(10);
  assert.equal(runs, 0);
});
