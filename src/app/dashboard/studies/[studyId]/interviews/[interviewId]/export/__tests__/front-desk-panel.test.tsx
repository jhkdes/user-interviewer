// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FrontDeskPanel } from "../front-desk-panel";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const URL = "/api/studies/study-1/interviews/int-1/frontdesk-approval";

function renderPanel(props: Partial<ComponentProps<typeof FrontDeskPanel>> = {}) {
  return render(
    <FrontDeskPanel
      studyId="study-1"
      interviewId="int-1"
      status={{ kind: "not-approved" }}
      savedVersion="sha256:abc"
      blocker={null}
      changedTurns={[]}
      redactedTexts={[]}
      {...props}
    />,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  refresh.mockClear();
  cleanup();
});

describe("FrontDeskPanel", () => {
  it("approves the version on the page after confirmation", async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("confirm", () => true);
    renderPanel();

    await userEvent.click(screen.getByRole("button", { name: "Approve for Front Desk" }));

    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(fetchSpy).toHaveBeenCalledWith(URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expectedVersion: "sha256:abc" }),
    });
  });

  it("does nothing if the admin cancels", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("confirm", () => false);
    renderPanel();

    await userEvent.click(screen.getByRole("button", { name: "Approve for Front Desk" }));

    expect(fetchSpy).not.toHaveBeenCalledWith(URL, expect.anything());
  });

  it("lists the proper nouns and warns before approving a person's name left in place", async () => {
    const fetchSpy = vi.fn(async (url: string) =>
      url.endsWith("/proper-nouns")
        ? {
            ok: true,
            json: async () => ({
              nouns: [
                { text: "Jay", kind: "person" },
                { text: "Acme", kind: "company" },
              ],
              originalTexts: ["Hi Jay.", "I work at Acme."],
            }),
          }
        : { ok: true, json: async () => ({}) },
    );
    vi.stubGlobal("fetch", fetchSpy);
    const confirmSpy = vi.fn(() => false);
    vi.stubGlobal("confirm", confirmSpy);
    renderPanel({ redactedTexts: ["Hi Jay.", "I work at [Company]."] });

    expect(await screen.findByText("Jay (not replaced)")).toBeInTheDocument();
    expect(screen.getByText("[Company]")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Approve for Front Desk" }));
    expect(confirmSpy).toHaveBeenCalledWith(
      expect.stringContaining("these names are not replaced everywhere: Jay."),
    );
  });

  it("shows the server's error, e.g. when the text changed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({ error: "Reload and review it again." }),
      }),
    );
    vi.stubGlobal("confirm", () => true);
    renderPanel();

    await userEvent.click(screen.getByRole("button", { name: "Approve for Front Desk" }));

    expect(await screen.findByText("Reload and review it again.")).toBeInTheDocument();
  });

  it("disables approval and says why when the interview can't be approved", () => {
    renderPanel({ blocker: "Only completed interviews can be approved." });
    expect(screen.getByRole("button", { name: "Approve for Front Desk" })).toBeDisabled();
    expect(screen.getByText("Only completed interviews can be approved.")).toBeInTheDocument();
  });

  it("offers withdrawal once approved", async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("confirm", () => true);
    renderPanel({
      status: { kind: "approved", participantId: "P3", approvedAt: "2026-12-01T10:00:00.000Z" },
    });

    expect(screen.getByText(/Approved as P3/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Withdraw from Front Desk" }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith(URL, { method: "DELETE" }));
  });

  it("explains that re-approving a withdrawn interview keeps its participant ID", () => {
    renderPanel({ status: { kind: "withdrawn", participantId: "P3" } });
    expect(screen.getByText(/publishes it as P3/)).toBeInTheDocument();
  });

  it("shows the redaction's changes as a word diff", () => {
    renderPanel({
      changedTurns: [
        {
          index: 1,
          speaker: "participant",
          segments: [
            { type: "same", text: "I work at " },
            { type: "removed", text: "Acme." },
            { type: "added", text: "[Company]." },
          ],
        },
      ],
    });

    expect(screen.getByText(/Changes from the original transcript \(1 turn\)/)).toBeInTheDocument();
    expect(screen.getByText("Acme.").tagName).toBe("DEL");
    expect(screen.getByText("[Company].").tagName).toBe("INS");
  });
});
