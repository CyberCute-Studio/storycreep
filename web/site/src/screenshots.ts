// The screenshots of the tool that the home page shows, with their markers
// (components/Screenshot.astro). The images are of the sample project in
// the tool as the server serves it, which web/app's screenshot script takes
// anew (web/app/screenshots/site.shots.ts, CONTRIBUTING.md). A marker's
// place is the percentage of the image's width and height that its centre
// is at, as Tailwind classes, which the stylesheet then has: the server's
// Content-Security-Policy refuses a style attribute. Taking the screenshots
// again moves what the markers point at, so they are placed again too.

import type { ImageMetadata } from "astro";
import canvas from "./assets/screenshots/canvas.png";
import dependencies from "./assets/screenshots/dependencies.png";
import play from "./assets/screenshots/play.png";
import { t } from "./i18n";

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

export const canvasShot: Shot = {
  image: canvas,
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

export const dependenciesShot: Shot = {
  image: dependencies,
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

export const playShot: Shot = {
  image: play,
  alt: t("site.shot.play.alt"),
  caption: t("site.shot.play.caption"),
  markers: [
    { x: "left-[13%]", y: "top-[58%]", label: t("site.shot.play.board") },
    { x: "left-[68%]", y: "top-[62%]", label: t("site.shot.play.line") },
    { x: "left-[68%]", y: "top-[80%]", label: t("site.shot.play.choices") },
  ],
};
