/**
 * Triggers a native browser download for a JSON payload.
 *
 * Keeps all Blob/URL/anchor DOM usage isolated so tests can mock the browser
 * APIs. Revokes the object URL on a short timer after the click; if setup or
 * click fails, the anchor is removed and the URL is revoked immediately.
 */
export function downloadJson(filename: string, json: string): void {
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  let anchor: HTMLAnchorElement | null = null;

  try {
    anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
  } catch (error) {
    if (anchor && anchor.parentNode) {
      anchor.parentNode.removeChild(anchor);
    }
    URL.revokeObjectURL(url);
    throw error;
  }

  if (anchor && anchor.parentNode) {
    anchor.parentNode.removeChild(anchor);
  }

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
