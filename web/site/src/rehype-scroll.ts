// A rehype plugin that lets a reader scroll a wide table or block of code
// of a page of the documentation sideways on a narrow screen without the
// page scrolling (PRD FR-PUB-06 AC3): each table goes into a region of its
// own, which scrolls, and each block of code scrolls itself; both take the
// focus, so that a reader without a mouse scrolls them with the keyboard.

import { t } from "./i18n.ts";

/** A node of an HTML syntax tree, of the kinds that the plugin reads. */
interface HtmlNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HtmlNode[];
}

/** Calls visit with each element of node's tree whose parent is parent. */
function walk(
  node: HtmlNode,
  visit: (n: HtmlNode, parent: HtmlNode, i: number) => void,
): void {
  const children = node.children ?? [];
  for (let i = 0; i < children.length; i++) {
    // The child as it was, whose children visit's replacement of it, a
    // region around it, does not change.
    const child = children[i];
    visit(child, node, i);
    walk(child, visit);
  }
}

/** Returns the rehype plugin. */
export function scrollableBlocks() {
  return () => (tree: HtmlNode) => {
    walk(tree, (node, parent, i) => {
      if (node.type !== "element") {
        return;
      }
      if (node.tagName === "table") {
        (parent.children as HtmlNode[])[i] = {
          type: "element",
          tagName: "div",
          properties: {
            className: ["docs-scroll"],
            tabIndex: 0,
            role: "region",
            ariaLabel: t("site.docs.table_label"),
          },
          children: [node],
        };
      } else if (node.tagName === "pre") {
        node.properties = { ...node.properties, tabIndex: 0 };
      }
    });
  };
}
