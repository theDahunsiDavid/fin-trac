import { describe, it, expect, afterEach } from "vitest";
import {
  LEGACY_CATEGORIES,
  DEFAULT_CATEGORY_NAME,
} from "./legacyCategories";
import { DEFAULT_CATEGORIES } from "./schema";
import { CategoryRepository } from "../repos/CategoryRepository";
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
});
