import { t } from "../../shared";

export type TubeShelfTheme = "dark" | "light";

export interface ToastControllerOptions {
  root?: HTMLElement;
  detectTheme?: () => TubeShelfTheme;
}

export interface ToastController {
  show(message: string, durationMs?: number): void;
  showProgress(message: string, onAbort: () => void): void;
  updateProgress(message: string): void;
  complete(message: string, durationMs?: number): void;
  dismiss(): void;
}

export function detectYouTubeTheme(doc: Document = document): TubeShelfTheme {
  const docEl = doc.documentElement;
  if (docEl.hasAttribute("dark")) {
    return "dark";
  }
  const ytdApp = doc.querySelector("ytd-app");
  if (ytdApp?.hasAttribute("dark")) {
    return "dark";
  }
  return "light";
}

export function createToastController(
  options?: ToastControllerOptions,
): ToastController {
  const detectTheme = options?.detectTheme ?? detectYouTubeTheme;

  let container: HTMLDivElement | null = null;
  let card: HTMLDivElement | null = null;
  let messageEl: HTMLSpanElement | null = null;
  let abortBtn: HTMLButtonElement | null = null;
  let dismissTimer: number | null = null;
  let abortHandler: (() => void) | null = null;

  function clearTimer(): void {
    if (dismissTimer !== null) {
      window.clearTimeout(dismissTimer);
      dismissTimer = null;
    }
  }

  function ensureElements(): void {
    const mountTarget =
      options?.root ?? document.body ?? document.documentElement;
    if (!container) {
      container = document.createElement("div");
      container.className = "tubeshelf-toast-root";

      card = document.createElement("div");
      card.className = "tubeshelf-toast";
      card.setAttribute("role", "status");
      card.setAttribute("aria-live", "polite");
      card.hidden = true;

      messageEl = document.createElement("span");
      messageEl.className = "tubeshelf-toast-message";

      abortBtn = document.createElement("button");
      abortBtn.type = "button";
      abortBtn.className = "tubeshelf-toast-abort-btn";
      abortBtn.textContent = t("toastAbort");
      abortBtn.hidden = true;
      abortBtn.addEventListener("click", () => {
        if (abortHandler) {
          abortHandler();
        }
      });

      card.append(messageEl, abortBtn);
      container.appendChild(card);
    }

    if (mountTarget && container.parentElement !== mountTarget) {
      mountTarget.appendChild(container);
    }

    container.dataset.ytTheme = detectTheme();
  }

  function scheduleAutoDismiss(durationMs: number): void {
    clearTimer();
    dismissTimer = window.setTimeout(() => {
      dismiss();
    }, durationMs);
  }

  function show(message: string, durationMs = 3000): void {
    clearTimer();
    ensureElements();
    abortHandler = null;
    if (messageEl && abortBtn && card) {
      messageEl.textContent = message;
      abortBtn.hidden = true;
      card.hidden = false;
    }
    scheduleAutoDismiss(durationMs);
  }

  function showProgress(message: string, onAbort: () => void): void {
    clearTimer();
    ensureElements();
    abortHandler = onAbort;
    if (messageEl && abortBtn && card) {
      messageEl.textContent = message;
      abortBtn.hidden = false;
      card.hidden = false;
    }
  }

  function updateProgress(message: string): void {
    if (!card || card.hidden || !messageEl) {
      return;
    }
    messageEl.textContent = message;
  }

  function complete(message: string, durationMs = 3000): void {
    show(message, durationMs);
  }

  function dismiss(): void {
    clearTimer();
    abortHandler = null;
    if (card && abortBtn && messageEl) {
      card.hidden = true;
      abortBtn.hidden = true;
      messageEl.textContent = "";
    }
  }

  return {
    show,
    showProgress,
    updateProgress,
    complete,
    dismiss,
  };
}
