// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { NO_ANONYMIZATION } from "@/domain";
import { FrontDeskBadge } from "../front-desk-badge";

afterEach(cleanup);

const at = new Date("2026-12-01T10:00:00.000Z");

describe("FrontDeskBadge", () => {
  it("shows the participant ID of an approved interview", () => {
    render(
      <FrontDeskBadge
        interview={{
          anonymization: {
            ...NO_ANONYMIZATION,
            approvedAt: at,
            approvedBy: "admin",
            version: "sha256:x",
            publicParticipantId: "P3",
          },
        }}
      />,
    );
    expect(screen.getByText("Front Desk · P3")).toBeInTheDocument();
  });

  it("marks a withdrawn interview", () => {
    render(
      <FrontDeskBadge
        interview={{
          anonymization: { ...NO_ANONYMIZATION, withdrawnAt: at, publicParticipantId: "P3" },
        }}
      />,
    );
    expect(screen.getByText("Front Desk withdrawn")).toBeInTheDocument();
  });

  it("shows nothing for an interview never approved", () => {
    const { container } = render(
      <FrontDeskBadge interview={{ anonymization: NO_ANONYMIZATION }} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
