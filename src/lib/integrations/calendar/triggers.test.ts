import { describe, expect, it, vi } from "vitest";

import {
  asCalendar,
  calendarEventFixture,
  contextWithCalendar,
} from "./test-support";
import {
  eventChangedTrigger,
  eventCreatedTrigger,
  eventStartingSoonTrigger,
  listChangedEvents,
  listUpcomingEvents,
} from "./triggers";

const NOW = new Date("2026-12-15T12:00:00Z");

function triggerEvent(ref: { eventId: string; calendarId?: string }) {
  return {
    userId: "user-1",
    triggerType: "calendar.event_starting_soon",
    eventId: ref.eventId,
    ref,
    occurredAt: NOW.toISOString(),
  };
}

describe("calendar.event_starting_soon hydrate", () => {
  it("returns the event with meeting link and attendees", async () => {
    const { cal, mocks } = asCalendar({
      eventsGet: vi.fn(async () => ({
        data: calendarEventFixture({
          id: "evt-1",
          summary: "Interview",
          location: "Google Meet",
          description: "Bring your CV",
          hangoutLink: "https://meet.google.com/abc-defg-hij",
          attendees: [
            { email: "ana@example.com", displayName: "Ana" },
            { email: "bob@example.com" },
          ],
        }),
      })),
    });

    const output = await eventStartingSoonTrigger.hydrate(
      triggerEvent({ eventId: "evt-1" }),
      contextWithCalendar(cal, NOW),
    );

    expect(mocks.eventsGet).toHaveBeenCalledWith({
      calendarId: "primary",
      eventId: "evt-1",
    });
    expect(output).toEqual({
      eventId: "evt-1",
      title: "Interview",
      start: "2026-12-15T14:00:00+05:30",
      end: "2026-12-15T14:30:00+05:30",
      location: "Google Meet",
      description: "Bring your CV",
      meetingLink: "https://meet.google.com/abc-defg-hij",
      attendees: ["Ana", "bob@example.com"],
    });
  });

  it("uses the calendar id from the event ref", async () => {
    const { cal, mocks } = asCalendar({
      eventsGet: vi.fn(async () => ({
        data: calendarEventFixture({ start: { date: "2026-12-15" } }),
      })),
    });

    await eventStartingSoonTrigger.hydrate(
      triggerEvent({ eventId: "evt-1", calendarId: "team@example.com" }),
      contextWithCalendar(cal, NOW),
    );

    expect(mocks.eventsGet).toHaveBeenCalledWith({
      calendarId: "team@example.com",
      eventId: "evt-1",
    });
  });

  it("falls back to a conference video entry point for the meeting link", async () => {
    const { cal } = asCalendar({
      eventsGet: vi.fn(async () => ({
        data: calendarEventFixture({
          hangoutLink: undefined,
          conferenceData: {
            entryPoints: [
              { entryPointType: "phone", uri: "tel:+123" },
              { entryPointType: "video", uri: "https://zoom.example/j/1" },
            ],
          },
        }),
      })),
    });

    const output = await eventStartingSoonTrigger.hydrate(
      triggerEvent({ eventId: "evt-1" }),
      contextWithCalendar(cal, NOW),
    );

    expect(output.meetingLink).toBe("https://zoom.example/j/1");
  });
});

describe("calendar.event_created hydrate", () => {
  it("maps the freshly fetched event", async () => {
    const { cal } = asCalendar({
      eventsGet: vi.fn(async () => ({
        data: calendarEventFixture({ id: "evt-9", summary: "New" }),
      })),
    });

    const output = await eventCreatedTrigger.hydrate(
      triggerEvent({ eventId: "evt-9" }),
      contextWithCalendar(cal, NOW),
    );

    expect(output.eventId).toBe("evt-9");
    expect(output.title).toBe("New");
  });
});

describe("calendar.event_changed hydrate", () => {
  it("reports cancelled: true when the event is gone", async () => {
    const notFound = Object.assign(new Error("Not Found"), { code: 404 });
    const { cal } = asCalendar({
      eventsGet: vi.fn(async () => {
        throw notFound;
      }),
    });

    const output = await eventChangedTrigger.hydrate(
      triggerEvent({ eventId: "evt-gone" }),
      contextWithCalendar(cal, NOW),
    );

    expect(output).toEqual({
      eventId: "evt-gone",
      title: "",
      start: "",
      end: "",
      location: "",
      description: "",
      meetingLink: "",
      attendees: [],
      cancelled: true,
    });
  });

  it("reports cancelled: true for a cancelled API event", async () => {
    const { cal } = asCalendar({
      eventsGet: vi.fn(async () => ({
        data: calendarEventFixture({ id: "evt-1", status: "cancelled" }),
      })),
    });

    const output = await eventChangedTrigger.hydrate(
      triggerEvent({ eventId: "evt-1" }),
      contextWithCalendar(cal, NOW),
    );

    expect(output.cancelled).toBe(true);
    expect(output.title).toBe("Standup");
  });

  it("reports cancelled: false for an ordinary edit", async () => {
    const { cal } = asCalendar({
      eventsGet: vi.fn(async () => ({
        data: calendarEventFixture({ id: "evt-1", status: "confirmed" }),
      })),
    });

    const output = await eventChangedTrigger.hydrate(
      triggerEvent({ eventId: "evt-1" }),
      contextWithCalendar(cal, NOW),
    );

    expect(output.cancelled).toBe(false);
  });

  it("rethrows non-404 errors", async () => {
    const boom = Object.assign(new Error("boom"), { code: 500 });
    const { cal } = asCalendar({
      eventsGet: vi.fn(async () => {
        throw boom;
      }),
    });

    await expect(
      eventChangedTrigger.hydrate(
        triggerEvent({ eventId: "evt-1" }),
        contextWithCalendar(cal, NOW),
      ),
    ).rejects.toBe(boom);
  });
});

describe("listUpcomingEvents", () => {
  it("lists expanded events ordered by start", async () => {
    const eventsList = vi.fn(async () => ({
      data: { items: [{ id: "e1" }, { id: "e2" }] },
    }));
    const { cal } = asCalendar({ eventsList });

    const from = new Date("2026-12-15T00:00:00Z");
    const to = new Date("2026-12-16T00:00:00Z");
    const events = await listUpcomingEvents(cal, from, to, {
      maxResults: 10,
    });

    expect(events.map((event) => event.id)).toEqual(["e1", "e2"]);
    expect(eventsList).toHaveBeenCalledWith({
      calendarId: "primary",
      timeMin: from.toISOString(),
      timeMax: to.toISOString(),
      singleEvents: true,
      orderBy: "startTime",
      showDeleted: false,
      maxResults: 10,
      pageToken: undefined,
    });
  });

  it("follows nextPageToken until the requested count is reached", async () => {
    const eventsList = vi
      .fn()
      .mockResolvedValueOnce({
        data: { items: [{ id: "e1" }], nextPageToken: "p2" },
      })
      .mockResolvedValueOnce({ data: { items: [{ id: "e2" }] } });
    const { cal } = asCalendar({ eventsList });

    const events = await listUpcomingEvents(
      cal,
      new Date("2026-12-15T00:00:00Z"),
      new Date("2026-12-16T00:00:00Z"),
      { maxResults: 2 },
    );

    expect(events.map((event) => event.id)).toEqual(["e1", "e2"]);
    expect(eventsList).toHaveBeenCalledTimes(2);
  });
});

describe("listChangedEvents", () => {
  it("lists changes since updatedMin, including cancellations", async () => {
    const eventsList = vi.fn(async () => ({
      data: {
        items: [
          { id: "e1", status: "confirmed" },
          { id: "e2", status: "cancelled" },
        ],
      },
    }));
    const { cal } = asCalendar({ eventsList });

    const updatedMin = new Date("2026-12-15T11:00:00Z");
    const events = await listChangedEvents(cal, updatedMin);

    expect(events).toHaveLength(2);
    expect(eventsList).toHaveBeenCalledWith({
      calendarId: "primary",
      updatedMin: updatedMin.toISOString(),
      showDeleted: true,
      singleEvents: true,
      maxResults: 250,
      pageToken: undefined,
    });
  });
});
