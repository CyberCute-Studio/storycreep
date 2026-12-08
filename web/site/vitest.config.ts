import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The build's tests build the site twice, which takes a while, and the
    // first build of a checkout makes every image.
    testTimeout: 60_000,
    hookTimeout: 600_000,
  },
});
