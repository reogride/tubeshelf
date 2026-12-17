const SVG_NS = "http://www.w3.org/2000/svg";

export type ChevronDirection = "right" | "down" | "up" | "left";

interface StrokeSvgOptions {
  fill?: string;
  strokeWidth?: string;
  circles?: ReadonlyArray<{ cx: string; cy: string; r: string }>;
}

function createStrokeSvg(
  size: number,
  pathDatas: readonly string[],
  options?: StrokeSvgOptions,
): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", options?.fill ?? "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", options?.strokeWidth ?? "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  if (options?.circles) {
    for (const circleSpec of options.circles) {
      const circle = document.createElementNS(SVG_NS, "circle");
      circle.setAttribute("cx", circleSpec.cx);
      circle.setAttribute("cy", circleSpec.cy);
      circle.setAttribute("r", circleSpec.r);
      svg.appendChild(circle);
    }
  }

  for (const d of pathDatas) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

export function createRefreshIcon(size = 15): SVGSVGElement {
  return createStrokeSvg(size, [
    "M21 12a9 9 0 0 0-15.5-6.36L3 8",
    "M3 3v5h5",
    "M3 12a9 9 0 0 0 15.5 6.36L21 16",
    "M21 21v-5h-5",
  ]);
}

export function createDownloadIcon(size = 15): SVGSVGElement {
  return createStrokeSvg(size, [
    "M12 3v12",
    "M8 11l4 4 4-4",
    "M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2",
  ]);
}

export function createUploadIcon(size = 15): SVGSVGElement {
  return createStrokeSvg(size, [
    "M12 15V3",
    "M8 7l4-4 4 4",
    "M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2",
  ]);
}

export function createTrashIcon(size = 15): SVGSVGElement {
  return createStrokeSvg(size, [
    "M3 6h18",
    "M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2",
    "M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6",
  ]);
}

export function createStarIcon(size = 15, filled = false): SVGSVGElement {
  return createStrokeSvg(
    size,
    [
      "M12 2.5l2.9 5.88 6.5.94-4.7 4.58 1.1 6.47L12 17.3l-5.8 3.07 1.1-6.47-4.7-4.58 6.5-.94L12 2.5z",
    ],
    {
      fill: filled ? "currentColor" : "none",
    },
  );
}

export function createFolderIcon(size = 15): SVGSVGElement {
  return createStrokeSvg(size, [
    "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z",
  ]);
}

export function createSearchIcon(size = 15): SVGSVGElement {
  return createStrokeSvg(size, ["M20 20l-3.5-3.5"], {
    circles: [{ cx: "11", cy: "11", r: "7" }],
  });
}

export function createSettingsIcon(size = 15): SVGSVGElement {
  return createStrokeSvg(
    size,
    [
      "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.79 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z",
    ],
    {
      circles: [{ cx: "12", cy: "12", r: "3" }],
    },
  );
}

export function createBellIcon(size = 15, filled = false): SVGSVGElement {
  const svg = createStrokeSvg(size, ["M13.73 21a2 2 0 0 1-3.46 0"]);
  const bellBody = document.createElementNS(SVG_NS, "path");
  bellBody.setAttribute("d", "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9");
  bellBody.setAttribute("fill", filled ? "currentColor" : "none");
  svg.prepend(bellBody);
  return svg;
}

export function createPlusIcon(size = 15): SVGSVGElement {
  return createStrokeSvg(size, ["M12 5v14", "M5 12h14"]);
}

export function createChevronIcon(
  size = 15,
  direction: ChevronDirection = "right",
): SVGSVGElement {
  switch (direction) {
    case "right":
      return createStrokeSvg(size, ["M9 6l6 6-6 6"]);
    case "down":
      return createStrokeSvg(size, ["M6 9l6 6 6-6"]);
    case "up":
      return createStrokeSvg(size, ["M6 15l6-6 6 6"]);
    case "left":
      return createStrokeSvg(size, ["M15 6l-6 6 6 6"]);
  }
}

export function createEditIcon(size = 15): SVGSVGElement {
  return createStrokeSvg(size, [
    "M12 20h9",
    "M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z",
  ]);
}

export function createArrowUpIcon(size = 15): SVGSVGElement {
  return createStrokeSvg(size, ["M12 19V5", "M5 12l7-7 7 7"]);
}

export function createArrowDownIcon(size = 15): SVGSVGElement {
  return createStrokeSvg(size, ["M12 5v14", "M19 12l-7 7-7-7"]);
}

export function createLinkIcon(size = 15): SVGSVGElement {
  return createStrokeSvg(size, [
    "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71",
    "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
  ]);
}

export function createCloseIcon(size = 15): SVGSVGElement {
  return createStrokeSvg(size, ["M18 6L6 18", "M6 6l12 12"]);
}

export function createExternalLinkIcon(size = 15): SVGSVGElement {
  return createStrokeSvg(size, [
    "M15 3h6v6",
    "M10 14L21 3",
    "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6",
  ]);
}

export function createCheckSquareIcon(size = 15): SVGSVGElement {
  return createStrokeSvg(size, [
    "M9 11l3 3L22 4",
    "M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
  ]);
}

export function createCopyIcon(size = 15): SVGSVGElement {
  return createStrokeSvg(size, [
    "M9 9h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z",
    "M5 15H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1",
  ]);
}
