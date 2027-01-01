import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { usePrivacyMode, PRIVACY_MODE_STORAGE_KEY } from "./usePrivacyMode";

describe("usePrivacyMode", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("defaults to visible when nothing is stored", () => {
    const { result } = renderHook(() => usePrivacyMode());
    expect(result.current.amountsHidden).toBe(false);
  });

  it("restores the hidden state from localStorage", () => {
    localStorage.setItem(PRIVACY_MODE_STORAGE_KEY, "hidden");
    const { result } = renderHook(() => usePrivacyMode());
    expect(result.current.amountsHidden).toBe(true);
  });

  it("persists toggles to localStorage", () => {
    const { result } = renderHook(() => usePrivacyMode());

    act(() => result.current.toggleAmountsHidden());
    expect(result.current.amountsHidden).toBe(true);
    expect(localStorage.getItem(PRIVACY_MODE_STORAGE_KEY)).toBe("hidden");

    act(() => result.current.toggleAmountsHidden());
    expect(result.current.amountsHidden).toBe(false);
    expect(localStorage.getItem(PRIVACY_MODE_STORAGE_KEY)).toBe("visible");
  });
});
