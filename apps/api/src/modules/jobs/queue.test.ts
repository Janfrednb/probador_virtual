import { test } from "node:test";
import assert from "node:assert/strict";
import { backoffMs } from "./queue.ts";

test("backoff: 10 s, 40 s, 160 s… con tope de 15 min", () => {
  assert.deepEqual([1, 2, 3].map(backoffMs), [10_000, 40_000, 160_000]);
  assert.equal(backoffMs(10), 15 * 60_000);
});
