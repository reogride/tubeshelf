export interface CategoryPillOptions {
  name: string;
  color: string;
}

export function createCategoryPill(
  options: CategoryPillOptions,
): HTMLSpanElement {
  const pill = document.createElement("span");
  pill.className = "ts-category-pill";

  const dot = document.createElement("span");
  dot.className = "ts-category-dot";
  dot.style.backgroundColor = options.color;
  dot.setAttribute("aria-hidden", "true");

  const label = document.createElement("span");
  label.className = "ts-category-pill-label";
  label.textContent = options.name;

  pill.append(dot, label);
  return pill;
}
