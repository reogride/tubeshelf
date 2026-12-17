import { t } from "../../shared";
import { createCloseIcon, createSearchIcon } from "../icons";

export interface SearchInputOptions {
  placeholder: string;
  value?: string;
  ariaLabel?: string;
  onInput: (value: string) => void;
}

export interface SearchInputHandle {
  element: HTMLDivElement;
  input: HTMLInputElement;
  setValue: (value: string) => void;
  focus: () => void;
}

export function createSearchInput(
  options: SearchInputOptions,
): SearchInputHandle {
  const wrapper = document.createElement("div");
  wrapper.className = "ts-search-box";

  const iconWrap = document.createElement("span");
  iconWrap.className = "ts-search-icon";
  iconWrap.appendChild(createSearchIcon(15));

  const input = document.createElement("input");
  input.type = "text";
  input.className = "ts-search-input";
  input.placeholder = options.placeholder;
  input.value = options.value ?? "";
  input.setAttribute("aria-label", options.ariaLabel ?? options.placeholder);

  const clearButton = document.createElement("button");
  clearButton.type = "button";
  clearButton.className = "ts-search-clear";
  clearButton.title = t("searchClear");
  clearButton.setAttribute("aria-label", t("searchClear"));
  clearButton.appendChild(createCloseIcon(13));

  function syncClearVisibility(): void {
    clearButton.hidden = input.value.length === 0;
  }

  syncClearVisibility();

  input.addEventListener("input", () => {
    syncClearVisibility();
    options.onInput(input.value);
  });

  clearButton.addEventListener("click", () => {
    if (input.value.length === 0) {
      return;
    }
    input.value = "";
    syncClearVisibility();
    options.onInput("");
    input.focus();
  });

  wrapper.append(iconWrap, input, clearButton);

  return {
    element: wrapper,
    input,
    setValue(value: string) {
      input.value = value;
      syncClearVisibility();
    },
    focus() {
      input.focus();
    },
  };
}
