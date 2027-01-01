import { useCallback, useEffect, useState } from "react";

export const PRIVACY_MODE_STORAGE_KEY = "fintrac:privacy-mode";

function readInitialHidden(): boolean {
  try {
    return localStorage.getItem(PRIVACY_MODE_STORAGE_KEY) === "hidden";
  } catch {
    return false;
  }
}

/**
 * Global "hide amounts" preference. Persisted to localStorage so a reload in
 * public never flashes balances; defaults to visible when unset or storage is
 * unavailable.
 */
export const usePrivacyMode = () => {
  const [amountsHidden, setAmountsHidden] = useState(readInitialHidden);

  useEffect(() => {
    try {
      localStorage.setItem(
        PRIVACY_MODE_STORAGE_KEY,
        amountsHidden ? "hidden" : "visible",
      );
    } catch {
      // Storage unavailable (private mode/quota): keep the in-memory state.
    }
  }, [amountsHidden]);

  const toggleAmountsHidden = useCallback(() => {
    setAmountsHidden((prev) => !prev);
  }, []);

  return { amountsHidden, toggleAmountsHidden };
};
