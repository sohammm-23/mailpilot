import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getClient: vi.fn(),
  gmail: vi.fn(),
  calendar: vi.fn(),
}));

vi.mock("@/lib/google/oauth", () => ({
  getGoogleClientForUser: mocks.getClient,
}));

vi.mock("googleapis", () => ({
  google: { gmail: mocks.gmail, calendar: mocks.calendar },
}));

import { createGoogleServices } from "./google-services";

describe("createGoogleServices", () => {
  it("builds Gmail and Calendar clients from the user's OAuth client", async () => {
    const auth = { kind: "oauth-client" };
    const gmailClient = { kind: "gmail" };
    const calendarClient = { kind: "calendar" };
    mocks.getClient.mockResolvedValue(auth);
    mocks.gmail.mockReturnValue(gmailClient);
    mocks.calendar.mockReturnValue(calendarClient);

    const services = await createGoogleServices("user-1");

    expect(mocks.getClient).toHaveBeenCalledWith("user-1");
    expect(mocks.gmail).toHaveBeenCalledWith({ version: "v1", auth });
    expect(mocks.calendar).toHaveBeenCalledWith({ version: "v3", auth });
    expect(services).toEqual({
      gmail: gmailClient,
      calendar: calendarClient,
    });
  });
});
