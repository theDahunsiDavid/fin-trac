import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivacyToggleButton } from "./PrivacyToggleButton";

describe("PrivacyToggleButton", () => {
  it("exposes the current state and toggles on click", async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    const { rerender } = render(
      <PrivacyToggleButton hidden={false} onToggle={onToggle} />,
    );

    const hideButton = screen.getByRole("button", { name: "Hide amounts" });
    expect(hideButton).toHaveAttribute("aria-pressed", "false");

    await user.click(hideButton);
    expect(onToggle).toHaveBeenCalledTimes(1);

    rerender(<PrivacyToggleButton hidden onToggle={onToggle} />);
    const showButton = screen.getByRole("button", { name: "Show amounts" });
    expect(showButton).toHaveAttribute("aria-pressed", "true");
  });
});
