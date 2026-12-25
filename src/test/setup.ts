import "@testing-library/jest-dom";
import fakeIndexedDB, { IDBKeyRange } from "fake-indexeddb";

// IndexedDB polyfill for jsdom test environment
Object.defineProperty(global, "indexedDB", {
  value: fakeIndexedDB,
  writable: true,
});

Object.defineProperty(global, "IDBKeyRange", {
  value: IDBKeyRange,
  writable: true,
});
