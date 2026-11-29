// Helpers in src/util.ts that are not covered through a command.
import { describe, expect, it } from "vitest";
import { pool, sleep } from "../src/util.ts";

describe("pool", () => {
  it("keeps the order of the results and never runs more than the limit at once", async () => {
    let running = 0;
    let peak = 0;
    const res = await pool([30, 5, 20, 1, 10], async (ms, i) => {
      peak = Math.max(peak, ++running);
      await sleep(ms);
      running--;
      return i * 10;
    }, 2);
    expect(res).toEqual([0, 10, 20, 30, 40]);
    expect(peak).toBe(2);
  });

  it("handles an empty list", async () => {
    expect(await pool([], async () => 1)).toEqual([]);
  });
});
