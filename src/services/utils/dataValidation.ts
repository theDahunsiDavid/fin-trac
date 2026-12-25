import type { Transaction } from "../../features/transactions/types";

/**
 * Data Validation Utility for FinTrac Personal Finance Tracker
 *
 * Provides comprehensive data validation for FinTrac's local-first architecture,
 * ensuring data integrity in Dexie.js local storage.
 * These validations are critical for maintaining financial data accuracy and
 * preventing corruption in stored records.
 *
 * Why this module exists:
 * - Financial data must be 100% accurate to maintain user trust
 * - Transaction validation prevents invalid data from corrupting calculations
 * - Import/export operations require validation to catch malformed data
 * - Development and testing need validation to ensure code quality
 */

/**
 * Comprehensive validation result for FinTrac transaction data validation
 *
 * Provides detailed feedback on transaction data integrity, essential for
 * maintaining financial accuracy and identifying data corruption issues
 * during data imports.
 */
export interface ValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  summary: {
    totalTransactions: number;
    validTransactions: number;
    invalidTransactions: number;
    duplicateIds: number;
    missingFields: number;
    invalidDates: number;
    invalidAmounts: number;
  };
}

/**
 * Validates a single transaction for data integrity and business rule compliance
 *
 * This is the core validation function for FinTrac transaction data, ensuring
 * that all financial records meet strict accuracy standards before storage.
 * Invalid transactions could corrupt financial calculations.
 *
 * Why this validation is critical in FinTrac:
 * - Financial data must be 100% accurate to maintain user trust
 * - Invalid amounts could corrupt balance calculations and reports
 * - Malformed dates break chronological ordering and analytics
 * - Missing required fields break record completeness
 * - Invalid currency codes break multi-currency support
 * - Improper types/categories disrupt financial categorization
 *
 * Connects to:
 * - TransactionRepository before saving new transactions
 * - TransactionForm for real-time validation feedback
 * - Data import utilities for validating external data
 * - Migration scripts to ensure data quality during upgrades
 *
 * Validation rules enforced:
 * - Required fields: id, date, description, amount, currency, type, category
 * - Date format: ISO 8601 (YYYY-MM-DD)
 * - Amount: positive number with max 2 decimal places
 * - Currency: 3-letter ISO 4217 code (USD, EUR, etc.)
 * - Type: must be 'credit' or 'debit' for proper accounting
 * - Timestamps: valid ISO datetime strings with logical ordering
 *
 * Assumptions:
 * - Transaction follows the FinTrac Transaction interface
 * - All required fields are present (not undefined)
 * - Optional fields (tags) follow expected format when present
 * - Business rules about amounts and dates are enforced
 *
 * Edge cases handled:
 * - Empty or whitespace-only descriptions
 * - Amounts with excessive decimal precision
 * - Invalid date strings that parse as NaN
 * - UpdatedAt timestamps earlier than createdAt
 * - Unreasonably large amounts (over $999M)
 * - Invalid currency code formats
 *
 * @param transaction - Transaction object to validate against FinTrac standards
 * @returns Array of error messages (empty array if valid)
 */
export function validateTransaction(transaction: Transaction): string[] {
  const errors: string[] = [];

  // Handle null/undefined input
  if (!transaction || typeof transaction !== "object") {
    errors.push("Transaction is required and must be an object");
    return errors;
  }

  // Required fields validation
  if (!transaction.id || typeof transaction.id !== "string") {
    errors.push("Transaction ID is required and must be a string");
  }

  if (!transaction.date || typeof transaction.date !== "string") {
    errors.push("Transaction date is required and must be a string");
  } else {
    // Validate ISO 8601 date format
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(transaction.date)) {
      errors.push("Transaction date must be in YYYY-MM-DD format");
    } else {
      const date = new Date(transaction.date);
      if (isNaN(date.getTime())) {
        errors.push("Transaction date is not a valid date");
      } else {
        // Check if the date components match the input (catches cases like Feb 30th)
        const [year, month, day] = transaction.date.split("-").map(Number);
        if (
          date.getFullYear() !== year ||
          date.getMonth() !== month - 1 ||
          date.getDate() !== day
        ) {
          errors.push("Transaction date is not a valid date");
        }
      }
    }
  }

  if (typeof transaction.description !== "string") {
    errors.push("Transaction description is required and must be a string");
  } else if (transaction.description.trim().length === 0) {
    errors.push("Transaction description cannot be empty");
  }

  if (typeof transaction.amount !== "number") {
    errors.push("Transaction amount must be a number");
  } else {
    if (transaction.amount <= 0) {
      errors.push("Transaction amount must be greater than 0");
    }
    if (transaction.amount > 999999999) {
      errors.push("Transaction amount is unreasonably large");
    }
    // Check for reasonable decimal places (max 2)
    const decimalPlaces = (transaction.amount.toString().split(".")[1] || "")
      .length;
    if (decimalPlaces > 2) {
      errors.push(
        "Transaction amount should not have more than 2 decimal places",
      );
    }
  }

  if (!transaction.currency || typeof transaction.currency !== "string") {
    errors.push("Transaction currency is required and must be a string");
  } else {
    // Validate currency format (3-letter code)
    const currencyRegex = /^[A-Z]{3}$/;
    if (!currencyRegex.test(transaction.currency)) {
      errors.push(
        "Transaction currency must be a 3-letter uppercase code (e.g., USD, EUR)",
      );
    }
  }

  if (
    !transaction.type ||
    (transaction.type !== "credit" && transaction.type !== "debit")
  ) {
    errors.push("Transaction type must be either 'credit' or 'debit'");
  }

  if (typeof transaction.category !== "string") {
    errors.push("Transaction category is required and must be a string");
  } else if (transaction.category.trim().length === 0) {
    errors.push("Transaction category cannot be empty");
  }

  // Optional fields validation
  if (transaction.tags !== undefined) {
    if (!Array.isArray(transaction.tags)) {
      errors.push("Transaction tags must be an array if provided");
    } else {
      transaction.tags.forEach((tag: unknown, index: number) => {
        if (typeof tag !== "string") {
          errors.push(`Transaction tag at index ${index} must be a string`);
        }
      });
    }
  }

  if (!transaction.createdAt || typeof transaction.createdAt !== "string") {
    errors.push("Transaction createdAt is required and must be a string");
  } else {
    const createdAt = new Date(transaction.createdAt);
    if (isNaN(createdAt.getTime())) {
      errors.push("Transaction createdAt is not a valid ISO date");
    }
  }

  if (!transaction.updatedAt || typeof transaction.updatedAt !== "string") {
    errors.push("Transaction updatedAt is required and must be a string");
  } else {
    const updatedAt = new Date(transaction.updatedAt);
    if (isNaN(updatedAt.getTime())) {
      errors.push("Transaction updatedAt is not a valid ISO date");
    }
  }

  // Logical validations
  if (transaction.createdAt && transaction.updatedAt) {
    const createdDate = new Date(transaction.createdAt);
    const updatedDate = new Date(transaction.updatedAt);
    if (!isNaN(createdDate.getTime()) && !isNaN(updatedDate.getTime())) {
      if (updatedDate < createdDate) {
        errors.push("Transaction updatedAt cannot be earlier than createdAt");
      }
    }
  }

  return errors;
}

/**
 * Validates a collection of transactions for batch data integrity verification
 *
 * Performs comprehensive validation on multiple transactions simultaneously,
 * essential for validating data imports and bulk data operations
 * in FinTrac. Provides detailed reporting on data quality issues across the entire
 * transaction dataset.
 *
 * Why this function is critical in FinTrac:
 * - Data imports from CSV/external sources need batch validation
 * - Migration scripts require comprehensive data integrity checks
 * - Bulk edit operations need validation before committing changes
 * - Database maintenance requires collection-level data quality reporting
 *
 * Connects to:
 * - CSV import utilities for validating external financial data
 * - Migration scripts for ensuring data integrity during upgrades
 * - Bulk transaction management operations
 * - Data quality monitoring and reporting features
 *
 * Validation checks performed:
 * - Individual transaction validation using validateTransaction()
 * - Duplicate ID detection across the entire collection
 * - Collection-level warnings for unusual patterns
 * - Performance warnings for large datasets
 * - Multi-currency usage analysis
 * - Category proliferation detection
 *
 * Assumptions:
 * - Input is an array of transaction objects
 * - Each transaction should follow FinTrac Transaction interface
 * - Duplicate IDs within the collection are not allowed
 * - Large collections (>10k transactions) may impact performance
 *
 * Edge cases handled:
 * - Empty transaction arrays
 * - Collections with duplicate transaction IDs
 * - Large datasets that may cause performance issues
 * - Collections with many categories or currencies
 * - Mixed valid and invalid transactions
 *
 * @param transactions - Array of Transaction objects to validate
 * @returns ValidationResult with detailed error reporting and statistics
 */
export function validateTransactions(
  transactions: Transaction[],
): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  let validTransactions = 0;
  let duplicateIds = 0;
  let missingFields = 0;
  let invalidDates = 0;
  let invalidAmounts = 0;

  // Handle null/undefined or non-array input
  if (!transactions || !Array.isArray(transactions)) {
    errors.push("Transactions must be an array");
    return {
      isValid: false,
      errors,
      warnings,
      summary: {
        totalTransactions: 0,
        validTransactions: 0,
        invalidTransactions: 0,
        duplicateIds: 0,
        missingFields: 0,
        invalidDates: 0,
        invalidAmounts: 0,
      },
    };
  }

  // Check for duplicate IDs
  const idMap = new Map<string, number>();
  transactions.forEach((transaction, index) => {
    if (transaction.id) {
      const existingIndex = idMap.get(transaction.id);
      if (existingIndex !== undefined) {
        errors.push(
          `Duplicate transaction ID "${transaction.id}" found at indices ${existingIndex} and ${index}`,
        );
        duplicateIds++;
      } else {
        idMap.set(transaction.id, index);
      }
    }
  });

  // Validate each transaction
  transactions.forEach((transaction, index) => {
    const transactionErrors = validateTransaction(transaction);

    if (transactionErrors.length === 0) {
      validTransactions++;
    } else {
      transactionErrors.forEach((error: string) => {
        errors.push(
          `Transaction ${index} (ID: ${transaction.id || "unknown"}): ${error}`,
        );
      });

      // Count specific error types for summary
      transactionErrors.forEach((error: string) => {
        if (error.includes("required") || error.includes("cannot be empty")) {
          missingFields++;
        }
        if (error.includes("date")) {
          invalidDates++;
        }
        if (error.includes("amount")) {
          invalidAmounts++;
        }
      });
    }
  });

  // Generate warnings for potential issues
  if (transactions.length === 0) {
    warnings.push("No transactions to validate");
  }

  if (transactions.length > 10000) {
    warnings.push("Large number of transactions may impact performance");
  }

  // Check for unusual patterns
  const categories = new Set(transactions.map((t) => t.category));
  if (categories.size > 50) {
    warnings.push(
      "Large number of categories detected - consider consolidation",
    );
  }

  const currencies = new Set(transactions.map((t) => t.currency));
  if (currencies.size > 1) {
    warnings.push("Multiple currencies detected - ensure proper handling");
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    summary: {
      totalTransactions: transactions.length,
      validTransactions,
      invalidTransactions: transactions.length - validTransactions,
      duplicateIds,
      missingFields,
      invalidDates,
      invalidAmounts,
    },
  };
}

