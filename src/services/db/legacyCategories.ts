/**
 * Canonical legacy category defaults for FinTrac
 *
 * Single source of truth for the predefined categories shown in the
 * transaction form and expense chart, and for the default category set
 * exposed by the schema and repository. IDs are stable for future default
 * generation only: stored category records are never rewritten, and
 * transactions reference categories by name string.
 */
export interface LegacyCategory {
  readonly id: string;
  readonly name: string;
  readonly color: string;
}

export const LEGACY_CATEGORIES: readonly LegacyCategory[] = [
  { id: "category_food", name: "Food", color: "emerald-400" },
  { id: "category_transport", name: "Transport", color: "blue-400" },
  {
    id: "category_entertainment",
    name: "Entertainment",
    color: "amber-400",
  },
  {
    id: "category_software_engineering",
    name: "Software Engineering",
    color: "purple-400",
  },
  { id: "category_hygiene", name: "Hygiene", color: "pink-400" },
  { id: "category_health", name: "Health", color: "green-400" },
  { id: "category_car_fuel", name: "Car Fuel", color: "orange-400" },
  { id: "category_other", name: "Other", color: "gray-400" },
];

export const DEFAULT_CATEGORY_NAME: string = LEGACY_CATEGORIES[0].name;
