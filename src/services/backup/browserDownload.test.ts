import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { downloadJson } from "./browserDownload";

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

describe("downloadJson", () => {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  let clickSpy: ReturnType<typeof vi.spyOn>;
  let events: string[];

  beforeEach(() => {
    events = [];
    URL.createObjectURL = vi.fn(() => "blob:mock-url");
    URL.revokeObjectURL = vi.fn();
    clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {
        const anchor = document.querySelector("a[download]");
        expect(anchor).not.toBeNull();
        events.push("click");
      });
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    clickSpy.mockRestore();
    document.querySelectorAll("a[download]").forEach((a) => a.remove());
    vi.restoreAllMocks();
  });

  it("creates a JSON blob, clicks a hidden anchor, and cleans up", async () => {
    downloadJson("fintrac-legacy-backup-20250302T091530123Z.json", '{"ok":true}');

    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    const blob = (URL.createObjectURL as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as Blob;
    expect(blob.type).toBe("application/json");
    expect(await readBlob(blob)).toBe('{"ok":true}');

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(events).toEqual(["click"]);

    // Anchor removed after the click.
    expect(document.querySelector("a[download]")).toBeNull();
    // URL revoked after the scheduled cleanup.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-url");
  });

  it("removes the anchor, revokes the URL, and rethrows when click fails", () => {
    clickSpy.mockImplementation(() => {
      throw new Error("click failed");
    });

    expect(() =>
      downloadJson("fintrac-legacy-backup-test.json", "{}"),
    ).toThrow("click failed");

    expect(document.querySelector("a[download]")).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-url");
  });
});
