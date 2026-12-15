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

function setExecCommand(impl: (command: string) => boolean) {
  const fn = vi.fn(impl);
  Object.defineProperty(document, "execCommand", {
    value: fn,
    configurable: true,
    writable: true,
  });
  return fn;
}

afterEach(() => {
  setClipboard(originalClipboard);
  Reflect.deleteProperty(document, "execCommand");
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
    setExecCommand((command) => {
      if (command !== "copy") return false;
      copiedValue = document.querySelector("textarea")?.value ?? "";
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
    const execCommand = setExecCommand(() => true);

    await expect(copyTextToClipboard("fallback")).resolves.toBe(true);
    expect(execCommand).toHaveBeenCalledWith("copy");
  });

  it("returns false when both paths fail", async () => {
    setClipboard(undefined);
    setExecCommand(() => false);

    await expect(copyTextToClipboard("nope")).resolves.toBe(false);
  });
});
