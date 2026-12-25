import { describe, it, expect, afterEach } from "vitest";
import { requestPersistentStorage } from "./persistentStorage";

const originalStorageDescriptor = Object.getOwnPropertyDescriptor(
  window.navigator,
  "storage",
);

function setStorage(value: unknown): void {
  Object.defineProperty(window.navigator, "storage", {
    value,
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  if (originalStorageDescriptor) {
    Object.defineProperty(
      window.navigator,
      "storage",
      originalStorageDescriptor,
    );
  } else {
    delete (window.navigator as unknown as Record<string, unknown>).storage;
  }
});

describe("requestPersistentStorage", () => {
  it("returns unsupported when navigator.storage is absent", async () => {
    setStorage(undefined);
    await expect(requestPersistentStorage()).resolves.toBe("unsupported");
  });

  it("returns unsupported when storage.persist is not a function", async () => {
    setStorage({});
    await expect(requestPersistentStorage()).resolves.toBe("unsupported");
    setStorage({ persist: "not-a-function" });
    await expect(requestPersistentStorage()).resolves.toBe("unsupported");
  });

  it("returns granted when persist resolves true", async () => {
    setStorage({ persist: () => Promise.resolve(true) });
    await expect(requestPersistentStorage()).resolves.toBe("granted");
  });

  it("returns denied when persist resolves false", async () => {
    setStorage({ persist: () => Promise.resolve(false) });
    await expect(requestPersistentStorage()).resolves.toBe("denied");
  });

  it("returns error when persist throws synchronously", async () => {
    setStorage({
      persist: () => {
        throw new Error("sync failure");
      },
    });
    await expect(requestPersistentStorage()).resolves.toBe("error");
  });

  it("returns error when persist rejects", async () => {
    setStorage({ persist: () => Promise.reject(new Error("async failure")) });
    await expect(requestPersistentStorage()).resolves.toBe("error");
  });
});
