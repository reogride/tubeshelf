import { t } from "../../shared";
import { createStarIcon } from "../icons";

export interface StarButtonOptions {
  favorite: boolean;
  label?: string;
  onToggle: () => void;
}

export function createStarButton(
  options: StarButtonOptions,
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ts-star-btn";
  button.dataset.favorite = options.favorite ? "true" : "false";
  const defaultLabel = options.favorite ? t("starRemove") : t("starAdd");
  const ariaLabel = options.label ?? defaultLabel;
  button.title = ariaLabel;
  button.setAttribute("aria-label", ariaLabel);
  button.setAttribute("aria-pressed", options.favorite ? "true" : "false");

  button.appendChild(createStarIcon(15, options.favorite));
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    options.onToggle();
  });

  return button;
}
