import React from "react";

interface BackupButtonProps {
  onBackupClick: () => void;
}

export const BackupButton: React.FC<BackupButtonProps> = ({
  onBackupClick,
}) => {
  return (
    <button
      type="button"
      onClick={onBackupClick}
      aria-label="Backup & Restore"
      title="Backup & Restore"
      className="p-2 rounded hover:bg-gray-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
    >
      <svg
        className="w-5 h-5 text-emerald-600"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1M12 4v12m0 0l-4-4m4 4l4-4"
        />
      </svg>
    </button>
  );
};
