import { CATEGORY_COLORS } from "../../domain";

export interface AvatarOptions {
  name: string;
  avatarUrl: string;
  size?: number;
  fallbackColor?: string;
}

function pickFallbackColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return CATEGORY_COLORS[hash % CATEGORY_COLORS.length] ?? CATEGORY_COLORS[0];
}

function extractInitial(name: string): string {
  const trimmed = name.trim();
  const firstChar = Array.from(trimmed)[0];
  return firstChar ? firstChar.toUpperCase() : "?";
}

function isLoadableAvatarUrl(url: string): boolean {
  const trimmed = url.trim();
  return trimmed.startsWith("https://") || trimmed.startsWith("http://");
}

export function createAvatar(options: AvatarOptions): HTMLSpanElement {
  const size = options.size ?? 28;
  const container = document.createElement("span");
  container.className = "ts-avatar";
  container.style.width = `${size}px`;
  container.style.height = `${size}px`;
  container.style.backgroundColor =
    options.fallbackColor ?? pickFallbackColor(options.name);
  container.setAttribute("aria-hidden", "true");

  const fallback = document.createElement("span");
  fallback.className = "ts-avatar-fallback";
  fallback.textContent = extractInitial(options.name);
  container.appendChild(fallback);

  if (isLoadableAvatarUrl(options.avatarUrl)) {
    const img = document.createElement("img");
    img.className = "ts-avatar-img";
    img.src = options.avatarUrl.trim();
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("error", () => {
      img.remove();
    });
    container.appendChild(img);
  }

  return container;
}
