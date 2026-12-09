import { describe, expect, it, vi } from "vitest";

// The tests' setup (setup.ts): Vitest's own waits wait as long as Testing
// Library's, rather than the second that they wait by default, which CI's
// Windows runner on Arm has outlasted for a wait that passes, unless their
// call gives a timeout of its own.

/** Returns a check that is true once ms have passed. */
function passed(ms: number): () => boolean {
  const start = Date.now();
  return () => Date.now() - start >= ms;
}

describe("the tests' waits", () => {
  it("wait longer than a second for vi.waitFor and vi.waitUntil", async () => {
    const ready = passed(1_500);
    await vi.waitFor(() => expect(ready()).toBe(true));
    const later = passed(1_500);
    await expect(vi.waitUntil(later)).resolves.toBe(true);
  });

  it("keep a timeout that a call gives, as a number or in its options", async () => {
    await expect(
      vi.waitFor(() => expect(false).toBe(true), { timeout: 100 }),
    ).rejects.toThrow();
    await expect(vi.waitUntil(() => false, 100)).rejects.toThrow();
  });
});
