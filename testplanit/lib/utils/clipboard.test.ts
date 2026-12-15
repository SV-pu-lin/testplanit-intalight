import { afterEach, describe, expect, it, vi } from "vitest";
import { copyTextToClipboard } from "./clipboard";

const originalClipboard = navigator.clipboard;

function setClipboard(value: unknown) {
  Object.defineProperty(navigator, "clipboard", {
    value,
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  setClipboard(originalClipboard);
  vi.restoreAllMocks();
});

describe("copyTextToClipboard", () => {
  it("uses navigator.clipboard.writeText when available", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });

    await expect(copyTextToClipboard("hello")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello");
  });

  it("falls back to execCommand when navigator.clipboard is unavailable (plain HTTP)", async () => {
    setClipboard(undefined);
    let copiedValue = "";
    const observer = { observed: null as HTMLTextAreaElement | null };
    vi.spyOn(document, "execCommand").mockImplementation((command) => {
      if (command !== "copy") return false;
      observer.observed = document.querySelector("textarea");
      copiedValue = observer.observed?.value ?? "";
      return true;
    });

    await expect(copyTextToClipboard("code();")).resolves.toBe(true);
    expect(copiedValue).toBe("code();");
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("falls back to execCommand when navigator.clipboard rejects", async () => {
    setClipboard({
      writeText: vi.fn().mockRejectedValue(new Error("NotAllowedError")),
    });
    const execCommand = vi
      .spyOn(document, "execCommand")
      .mockReturnValue(true);

    await expect(copyTextToClipboard("fallback")).resolves.toBe(true);
    expect(execCommand).toHaveBeenCalledWith("copy");
  });

  it("returns false when both paths fail", async () => {
    setClipboard(undefined);
    vi.spyOn(document, "execCommand").mockReturnValue(false);

    await expect(copyTextToClipboard("nope")).resolves.toBe(false);
  });
});
