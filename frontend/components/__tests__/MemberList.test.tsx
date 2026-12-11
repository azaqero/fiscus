import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import MemberList from "@/components/MemberList";

const member = "a".repeat(56);
const other = "b".repeat(56);

describe("MemberList", () => {
  it("shows one row per member with the short hash and role tags", () => {
    render(<MemberList members={[member, other]} admin={member} auditor={other} me={member} />);

    expect(screen.getByText("aaaaaaaaaa…aaaaaa")).toBeInTheDocument();
    expect(screen.getByText("bbbbbbbbbb…bbbbbb")).toBeInTheDocument();
    expect(screen.getByText("admin")).toBeInTheDocument();
    expect(screen.getByText("auditor")).toBeInTheDocument();
    expect(screen.getByText("you")).toBeInTheDocument();
  });

  it("keeps the full hash behind progressive disclosure", async () => {
    const user = userEvent.setup();
    render(<MemberList members={[member]} />);

    const summary = screen.getByText("aaaaaaaaaa…aaaaaa");
    const details = summary.closest("details");
    expect(details).not.toBeNull();
    expect(details!.open).toBe(false);

    await user.click(summary);
    expect(details!.open).toBe(true);
    expect(screen.getByText(member)).toBeInTheDocument();
  });
});
