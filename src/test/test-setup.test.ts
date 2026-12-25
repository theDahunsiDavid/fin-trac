import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { render, renderHook, screen } from '@testing-library/react';

/**
 * Testing infrastructure smoke tests.
 *
 * Verifies the globals configured in setup.ts (jsdom, jest-dom matchers,
 * fake-indexeddb, React Testing Library) are present and functional.
 * Feature behavior is covered by the co-located test suites.
 */

describe('FinTrac test setup', () => {
  it('exposes the Vitest globals', () => {
    expect(describe).toBeTypeOf('function');
    expect(it).toBeTypeOf('function');
    expect(expect).toBeTypeOf('function');
    expect(vi).toBeDefined();
  });

  it('runs in a jsdom environment with jest-dom matchers', () => {
    expect(window).toBeDefined();
    expect(document).toBeDefined();
    expect(globalThis).toBeDefined();

    render(createElement('p', null, 'setup-ready'));
    expect(screen.getByText('setup-ready')).toBeInTheDocument();
  });

  it('provides a working fake IndexedDB', async () => {
    expect(indexedDB).toBeDefined();
    expect(IDBKeyRange).toBeDefined();

    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('test-setup-check-db', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('items', { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('items', 'readwrite');
      tx.objectStore('items').put({ id: 'a', value: 1 });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    const stored = await new Promise((resolve, reject) => {
      const request = db
        .transaction('items')
        .objectStore('items')
        .get('a');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    expect(stored).toEqual({ id: 'a', value: 1 });
    db.close();
  });

  it('exposes React Testing Library utilities', () => {
    expect(typeof render).toBe('function');
    expect(typeof screen.getByText).toBe('function');

    const { result } = renderHook(() => 1 + 1);
    expect(result.current).toBe(2);
  });
});
