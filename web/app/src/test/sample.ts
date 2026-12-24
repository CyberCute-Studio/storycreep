// The sample project's files (server/internal/sample), as the tests of the
// demo read them from the disk, where its page has the archive in its script.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readSample, type Sample } from "../demo/sample";

/** Returns the file of the sample's directory of name. */
export function sampleFile(name: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(
    readFileSync(
      join(import.meta.dirname, "../../../../server/internal/sample", name),
    ),
  );
}

/** Returns the sample as the demo opens it. */
export function sampleProject(): Promise<Sample> {
  return readSample(sampleFile("the-lighthouse-keeper.zip"));
}
