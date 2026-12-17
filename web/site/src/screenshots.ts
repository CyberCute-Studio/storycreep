// The screenshots of the tool that the home page shows, with their markers
// (components/Screenshot.astro). The images are of the sample project in
// the tool as the server serves it, which web/app's screenshot script takes
// anew (web/app/screenshots/site.shots.ts, CONTRIBUTING.md). A marker's
// place is the percentage of the image's width and height that its centre
// is at, as Tailwind classes, which the stylesheet then has: the server's
// Content-Security-Policy refuses a style attribute. Taking the screenshots
// again moves what the markers point at, so they are placed again too. The
// texts are in the language of the page that shows the screenshots, whose
// images are of the tool in English.

import type { ImageMetadata } from "astro";
import canvasImage from "./assets/screenshots/canvas.png";
import dependenciesImage from "./assets/screenshots/dependencies.png";
import playImage from "./assets/screenshots/play.png";
import type { SiteI18n } from "./i18n.ts";

/** A numbered marker over a screenshot. */
export interface Marker {
  /** The Tailwind class of the marker's left, as left-[12%]. */
  x: string;
  /** The Tailwind class of the marker's top, as top-[30%]. */
  y: string;
  /** What the marker points at, which the caption's list says. */
  label: string;
}

/** A screenshot, as Screenshot.astro shows it. */
export interface Shot {
  image: ImageMetadata;
  alt: string;
  caption: string;
  markers: Marker[];
}

/** Returns the home page's screenshots, the canvas first, with their texts in the language of i18n. */
export function screenshots({ t }: SiteI18n): {
  canvas: Shot;
  dependencies: Shot;
  play: Shot;
} {
  const canvas: Shot = {
    image: canvasImage,
    alt: t("site.shot.canvas.alt"),
    caption: t("site.shot.canvas.caption"),
    markers: [
      { x: "left-[28%]", y: "top-[67%]", label: t("site.shot.canvas.nodes") },
      {
        x: "left-[43%]",
        y: "top-[62%]",
        label: t("site.shot.canvas.connections"),
      },
      {
        x: "left-[69%]",
        y: "top-[50%]",
        label: t("site.shot.canvas.inspector"),
      },
    ],
  };

  const dependencies: Shot = {
    image: dependenciesImage,
    alt: t("site.shot.dependencies.alt"),
    caption: t("site.shot.dependencies.caption"),
    markers: [
      {
        x: "left-[2%]",
        y: "top-[29%]",
        label: t("site.shot.dependencies.graph"),
      },
      {
        x: "left-[66%]",
        y: "top-[11%]",
        label: t("site.shot.dependencies.selected"),
      },
      {
        x: "left-[40%]",
        y: "top-[66%]",
        label: t("site.shot.dependencies.list"),
      },
    ],
  };

  const play: Shot = {
    image: playImage,
    alt: t("site.shot.play.alt"),
    caption: t("site.shot.play.caption"),
    markers: [
      { x: "left-[13%]", y: "top-[58%]", label: t("site.shot.play.board") },
      { x: "left-[68%]", y: "top-[62%]", label: t("site.shot.play.line") },
      { x: "left-[68%]", y: "top-[80%]", label: t("site.shot.play.choices") },
    ],
  };
  return { canvas, dependencies, play };
}
