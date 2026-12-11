// The docs' page that a new reader follows, as the documentation walkthrough
// reads it (walkthrough.spec.ts): its sections, and of each the commands,
// the links, and the names of the app's controls that it says, so that the
// walkthrough runs, opens, and presses what the page says alone, and fails
// where the page says it no longer, or where the app has it by another name.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** A section of the page, of a heading of the second level, whose steps the walkthrough follows. */
export class Section {
  readonly title: string;
  readonly #text: string;
  /** The directory of the page, from which its links to the repository's files lead. */
  readonly #dir: string;
  readonly #followed = new Set<string>();

  constructor(title: string, text: string, dir: string) {
    this.title = title;
    this.#text = text;
    this.#dir = dir;
  }

  /** Returns name, of a control, a page, or a key of the app, which the section writes in bold, and fails where it does not. */
  says(name: string): string {
    if (!this.#names().has(name)) {
      throw new Error(`“${this.title}” of the docs does not name “${name}”`);
    }
    this.#followed.add(name);
    return name;
  }

  /** Returns command, which the section writes as code, in a block of its own or in a line, and fails where it does not. */
  runs(command: string): string {
    if (
      !this.#blocks().includes(command) &&
      !this.#text.includes(`\`${command}\``)
    ) {
      throw new Error(`“${this.title}” of the docs does not run “${command}”`);
    }
    return command;
  }

  /** Reports whether the section says words, as it writes them, on however many lines. */
  tells(words: string): boolean {
    return this.#text.replace(/\s+/g, " ").includes(words);
  }

  /** Returns the address that the section opens, as <http://localhost:7777>. */
  opens(): string {
    const address = /<(https?:\/\/[^>]+)>/.exec(this.#text)?.[1];
    if (address === undefined) {
      throw new Error(`“${this.title}” of the docs opens no address`);
    }
    return address;
  }

  /** Returns the path of the repository's file that the section's link of name, as code, leads to, which a release's docs link to on GitHub. */
  downloads(name: string): string {
    const at = this.#text.indexOf(`[\`${name}\`](`);
    const href = /^[^(]*\(([^)]+)\)/.exec(this.#text.slice(at))?.[1];
    if (at < 0 || href === undefined) {
      throw new Error(`“${this.title}” of the docs links to no “${name}”`);
    }
    return resolve(this.#dir, href);
  }

  /** Returns the names that the section writes in bold and that the walkthrough has not followed. */
  left(): string[] {
    return [...this.#names()].filter((name) => !this.#followed.has(name));
  }

  /** Returns what the section writes in bold, but in its blocks of code. */
  #names(): Set<string> {
    const prose = this.#text.replace(/^ *```[\s\S]*?^ *```/gm, "");
    return new Set(
      [...prose.matchAll(/\*\*(.+?)\*\*/g)].map((match) => match[1]),
    );
  }

  /** Returns the section's blocks of commands, each as it is, without its indentation. */
  #blocks(): string[] {
    return [...this.#text.matchAll(/^( *)```sh\n([\s\S]*?)^ *```/gm)].map(
      (match) =>
        match[2]
          .split("\n")
          .map((line) => line.slice(match[1].length))
          .join("\n")
          .trim(),
    );
  }
}

/** Reads the docs' page named page, web/site/src/content/docs/<page>.md, and returns what finds its sections, by their titles. */
export function readGuide(page: string): (title: string) => Section {
  const dir = fileURLToPath(
    new URL("../../site/src/content/docs/", import.meta.url),
  );
  const text = readFileSync(resolve(dir, `${page}.md`), "utf8");
  return (title) => {
    const [, ...sections] = text.split(/^## /m);
    const found = sections.find((s) => s.startsWith(`${title}\n`));
    if (found === undefined) {
      throw new Error(`The docs' page ${page} has no section “${title}”`);
    }
    return new Section(title, found.slice(title.length + 1), dir);
  };
}
