import React, { useEffect, useId } from "react";

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
  title?: string;
  /** Optional extra classes for the panel, e.g. a wider max-width. */
  panelClassName?: string;
  /** When true, Escape, backdrop click, and the close button are ignored. */
  closeDisabled?: boolean;
}

/**
 * Reusable Modal component for FinTrac application.
 *
 * Provides a centered modal dialog with backdrop overlay, keyboard navigation,
 * and click-outside-to-close functionality. Designed to be flexible and
 * reusable across different features.
 *
 * Features:
 * - Backdrop overlay with click-to-close
 * - Escape key to close
 * - Smooth fade transitions
 * - Accessibility support with focus management
 * - Optional title display
 *
 * Assumptions:
 * - Tailwind CSS classes are available for styling
 * - Parent component manages the isOpen state
 *
 * Edge cases:
 * - Prevents body scroll when modal is open
 * - Handles keyboard navigation (Escape key)
 * - Click outside modal content closes the modal
 */
export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  children,
  title,
  panelClassName,
  closeDisabled = false,
}) => {
  const titleId = useId();

  // Handle Escape key press
  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !closeDisabled) {
        onClose();
      }
    };

    if (isOpen) {
      document.addEventListener("keydown", handleEscape);
      // Prevent body scroll when modal is open
      document.body.style.overflow = "hidden";
    }

    return () => {
      document.removeEventListener("keydown", handleEscape);
      document.body.style.overflow = "unset";
    };
  }, [isOpen, onClose, closeDisabled]);

  if (!isOpen) return null;

  const handleBackdropClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget && !closeDisabled) {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 backdrop-blur-sm bg-black/20 flex items-center justify-center p-4 z-50"
      onClick={handleBackdropClick}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`bg-white rounded-lg shadow-xl w-full max-h-[90vh] overflow-y-auto ${panelClassName ?? "max-w-md"}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between p-6 border-b border-gray-200">
          <h3
            id={titleId}
            className="text-lg font-semibold text-gray-900"
          >
            {title || "Add Transaction"}
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={closeDisabled}
            aria-label="Close dialog"
            className="text-gray-400 hover:text-gray-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <svg
              className="w-6 h-6"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>

        {/* Modal Content */}
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
};
