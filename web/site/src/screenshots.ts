// The screenshots of the tool that the home page shows, with their markers
// (components/Screenshot.astro). The images are of the sample project in
// the tool as the server serves it, which web/app's screenshot script takes
// anew (web/app/screenshots, CONTRIBUTING.md). A marker's place is the
// percentage of the image's width and height that its centre is at, as
// Tailwind classes, which the stylesheet then has: the server's
// Content-Security-Policy refuses a style attribute.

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
    { x: "left-[14%]", y: "top-[30%]", label: t("site.shot.canvas.boards") },
    { x: "left-[50%]", y: "top-[45%]", label: t("site.shot.canvas.nodes") },
    { x: "left-[86%]", y: "top-[30%]", label: t("site.shot.canvas.inspector") },
  ],
};

export const dependenciesShot: Shot = {
  image: dependencies,
  alt: t("site.shot.dependencies.alt"),
  caption: t("site.shot.dependencies.caption"),
  markers: [
    {
      x: "left-[20%]",
      y: "top-[30%]",
      label: t("site.shot.dependencies.variable"),
    },
    {
      x: "left-[55%]",
      y: "top-[40%]",
      label: t("site.shot.dependencies.usages"),
    },
    {
      x: "left-[80%]",
      y: "top-[60%]",
      label: t("site.shot.dependencies.boards"),
    },
  ],
};

export const playShot: Shot = {
  image: play,
  alt: t("site.shot.play.alt"),
  caption: t("site.shot.play.caption"),
  markers: [
    { x: "left-[40%]", y: "top-[40%]", label: t("site.shot.play.choices") },
    { x: "left-[82%]", y: "top-[30%]", label: t("site.shot.play.variables") },
    { x: "left-[60%]", y: "top-[75%]", label: t("site.shot.play.history") },
  ],
};
