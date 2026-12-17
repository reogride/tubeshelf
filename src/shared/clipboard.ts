/**
 * Copies plain text to the system clipboard with an off-screen textarea fallback.
 */
export async function copyTextToClipboard(
  text: string,
  doc?: Document,
): Promise<boolean> {
  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === "function"
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback to execCommand below when navigator.clipboard is unavailable or blocked.
    }
  }

  const targetDoc =
    doc ?? (typeof document !== "undefined" ? document : undefined);
  if (!targetDoc) {
    return false;
  }

  const mountTarget = targetDoc.body ?? targetDoc.documentElement;
  if (!mountTarget) {
    return false;
  }

  const textarea = targetDoc.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.top = "0";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";

  mountTarget.appendChild(textarea);
  let copied = false;
  try {
    textarea.select();
    copied =
      typeof targetDoc.execCommand === "function" &&
      targetDoc.execCommand("copy");
  } catch {
    copied = false;
  } finally {
    textarea.remove();
  }

  return copied;
}
