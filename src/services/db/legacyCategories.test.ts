import { describe, it, expect, afterEach } from "vitest";
import {
  LEGACY_CATEGORIES,
  DEFAULT_CATEGORY_NAME,
} from "./legacyCategories";
import { DEFAULT_CATEGORIES } from "./schema";
import { CategoryRepository } from "../repos/CategoryRepository";
import { RepositoryFactory } from "../repos/RepositoryFactory";
import { db } from "./db";

afterEach(async () => {
  await db.categories.clear();
});

describe("legacyCategories", () => {
  it("exposes the canonical names in order with unique stable IDs and colors", () => {
    expect(LEGACY_CATEGORIES.map(({ name }) => name)).toEqual([
      "Food",
      "Transport",
      "Entertainment",
      "Software Engineering",
      "Hygiene",
      "Health",
      "Car Fuel",
      "Other",
    ]);
    expect(LEGACY_CATEGORIES.map(({ id }) => id)).toEqual([
      "category_food",
      "category_transport",
      "category_entertainment",
      "category_software_engineering",
      "category_hygiene",
      "category_health",
      "category_car_fuel",
      "category_other",
    ]);
    expect(new Set(LEGACY_CATEGORIES.map(({ id }) => id)).size).toBe(8);
    expect(LEGACY_CATEGORIES.map(({ color }) => color)).toEqual([
      "emerald-400",
      "blue-400",
      "amber-400",
      "purple-400",
      "pink-400",
      "green-400",
      "orange-400",
      "gray-400",
    ]);
    expect(DEFAULT_CATEGORY_NAME).toBe("Food");
  });

  it("derives schema DEFAULT_CATEGORIES from the canonical list without IDs", () => {
    expect(DEFAULT_CATEGORIES).toEqual(
      LEGACY_CATEGORIES.map(({ name, color }) => ({ name, color })),
    );
    for (const category of DEFAULT_CATEGORIES) {
      expect(category).not.toHaveProperty("id");
    }
  });

  it("CategoryRepository.getDefaults returns canonical stable IDs and does not write", async () => {
    const repo = new CategoryRepository();
    const defaults = await repo.getDefaults();

    expect(defaults.map(({ id }) => id)).toEqual(
      LEGACY_CATEGORIES.map(({ id }) => id),
    );
    expect(defaults.map(({ name, color }) => ({ name, color }))).toEqual(
      LEGACY_CATEGORIES.map(({ name, color }) => ({ name, color })),
    );
    for (const category of defaults) {
      expect(category.createdAt).toEqual(expect.any(String));
      expect(category.updatedAt).toEqual(expect.any(String));
    }

    // getDefaults must not seed or write to storage.
    expect(await db.categories.count()).toBe(0);
    expect(await repo.count()).toBe(0);
  });

  it("CategoryRepository.initializeDefaults persists canonical stable IDs", async () => {
    const repo = new CategoryRepository();
    const created = await repo.initializeDefaults();

    const canonicalIds = LEGACY_CATEGORIES.map(({ id }) => id);
    expect(created.map(({ id }) => id)).toEqual(canonicalIds);

    const stored = await db.categories.toArray();
    expect(stored).toHaveLength(LEGACY_CATEGORIES.length);
    expect(stored.map(({ id }) => id).sort()).toEqual([...canonicalIds].sort());
    expect(stored.map(({ id }) => id)).toContain("category_food");
    expect(stored.map(({ id }) => id)).toContain("category_other");

    const byId = new Map(stored.map((category) => [category.id, category]));
    for (const canonical of LEGACY_CATEGORIES) {
      expect(byId.get(canonical.id)).toMatchObject({
        name: canonical.name,
        color: canonical.color,
      });
    }
  });

  it("CategoryRepository.initializeDefaults does not overwrite existing categories", async () => {
    const repo = new CategoryRepository();
    await repo.create({ name: "Custom", color: "blue-400" });
    const existingBefore = await db.categories.toArray();

    const created = await repo.initializeDefaults();

    expect(created).toEqual([]);
    expect(await db.categories.toArray()).toEqual(existingBefore);
  });

  it("does not seed categories on startup paths", async () => {
    const repo = RepositoryFactory.getCategoryRepository();
    expect(repo).toBeInstanceOf(CategoryRepository);

    new CategoryRepository();
    await repo.getDefaults();

    expect(await db.categories.count()).toBe(0);
  });
});
