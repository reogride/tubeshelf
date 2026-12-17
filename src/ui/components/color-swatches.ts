import { CATEGORY_COLORS } from "../../domain";
import { t } from "../../shared";

export interface ColorSwatchesOptions {
  selectedColor: string;
  onSelect: (color: string) => void;
  ariaLabel?: string;
}

export function createColorSwatches(
  options: ColorSwatchesOptions,
): HTMLDivElement {
  const container = document.createElement("div");
  container.className = "ts-swatches";
  container.setAttribute("role", "group");
  container.setAttribute(
    "aria-label",
    options.ariaLabel ?? t("colorSwatchesAria"),
  );

  const buttons: HTMLButtonElement[] = [];
  for (const color of CATEGORY_COLORS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ts-swatch-btn";
    btn.style.backgroundColor = color;
    btn.title = color;
    btn.setAttribute("aria-label", t("colorSwatchItemAria", color));
    btn.setAttribute(
      "aria-pressed",
      color === options.selectedColor ? "true" : "false",
    );
    btn.addEventListener("click", () => {
      for (const other of buttons) {
        other.setAttribute("aria-pressed", other === btn ? "true" : "false");
      }
      options.onSelect(color);
    });
    buttons.push(btn);
    container.appendChild(btn);
  }

  return container;
}
