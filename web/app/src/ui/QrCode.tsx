// A QR code, drawn as an SVG of its own paths, which needs no markup of a
// library's inserted as HTML, and no style that the page's policy would
// refuse (PRD NFR-SEC-09).

import { encode } from "uqr";

/**
 * The QR code of text, as an image whose accessible name is label, black on
 * white whatever the theme, as the cameras of authenticator apps read it,
 * with the quiet zone of four modules that the standard asks for.
 */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { size, data } = encode(text, { ecc: "M", border: 4 });
  let path = "";
  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) {
        path += `M${x} ${y}h1v1h-1z`;
      }
    });
  });
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      className="size-48 rounded-md"
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
