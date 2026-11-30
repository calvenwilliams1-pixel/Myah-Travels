import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ItineraryView from "./ItineraryView";

/**
 * Golden-file guard (photos consensus, 2026-11-30): an itinerary with
 * NO segment/stay photos must render byte-identical markup before and
 * after the photo feature lands. The snapshot was generated from the
 * pre-photo code. If this test fails after a change that is NOT about
 * photos, the change altered the client view — investigate.
 */

const segBase = {
  startTime: null,
  endTime: null,
  location: null,
  instructions: null,
  confirmation: null,
  referenceType: null,
  referenceLabel: null,
  departureAirport: null,
  arrivalAirport: null,
  departureDatetime: null,
  arrivalDatetime: null,
  airline: null,
  flightNumber: null,
  isHighlighted: false,
};

const itinerary = {
  id: 1,
  title: "Golden Trip",
  themePreset: null,
  fontPairing: null,
  themePack: null,
  themeArt: null,
  sections: [
    {
      id: 1,
      title: "Tokyo",
      baseCity: "Tokyo",
      startDate: "2027-03-20",
      endDate: "2027-03-22",
      themePresetOverride: null,
      stays: [
        {
          id: 1,
          hotelName: "Hotel A",
          address: "1 Street",
          checkInDate: "2027-03-20",
          checkOutDate: "2027-03-23",
          checkInTime: "15:00",
          checkOutTime: "11:00",
          kind: "hotel",
          cruiseLine: null,
          cabin: null,
          deck: null,
          embarkPort: null,
          disembarkPort: null,
          resortBrand: null,
          mealPlan: null,
          transfersIncluded: null,
          transfersNote: null,
        },
        {
          id: 2,
          hotelName: "Ship B",
          address: null,
          checkInDate: "2027-03-23",
          checkOutDate: "2027-03-25",
          checkInTime: null,
          checkOutTime: null,
          kind: "cruise",
          cruiseLine: "Line X",
          cabin: "8254",
          deck: "8",
          embarkPort: "Miami",
          disembarkPort: "Miami",
          resortBrand: null,
          mealPlan: null,
          transfersIncluded: null,
          transfersNote: null,
        },
      ],
      days: [
        {
          id: 1,
          date: "2027-03-20",
          dayNumber: 1,
          title: "Arrive",
          segments: [
            {
              ...segBase,
              id: 1,
              type: "activity",
              startTime: "09:00",
              endTime: "11:00",
              title: "Temple visit",
              location: "Asakusa",
              instructions: "Go early",
              isHighlighted: true,
            },
            {
              ...segBase,
              id: 2,
              type: "meal",
              startTime: "12:00",
              title: "Lunch",
              confirmation: "ABC123",
              referenceType: "confirmation",
            },
            {
              ...segBase,
              id: 3,
              type: "travel",
              title: "Flight to Tokyo",
              legs: [
                {
                  id: 1,
                  segmentId: 3,
                  legOrder: 1,
                  travelMode: "flight",
                  origin: "YYZ",
                  destination: "HND",
                  departureAt: "2027-03-20T13:05:00",
                  arrivalAt: "2027-03-21T16:20:00",
                  originTimezone: "America/Toronto",
                  destinationTimezone: "Asia/Tokyo",
                  operator: "Air Canada",
                  identifier: "AC001",
                  reference: null,
                },
              ],
            },
            { ...segBase, id: 4, type: "free_day", title: "Free afternoon" },
          ],
          blocks: [],
        },
      ],
    },
  ],
};

describe("ItineraryView golden (no photos)", () => {
  it("renders byte-identical markup to the pre-photo baseline", () => {
    const html = renderToStaticMarkup(
      <ItineraryView
        itinerary={itinerary as never}
        portalSlug="golden"
        mode="client"
        sitePalette={{ primary: "#111111", accent: "#222222" }}
        coverImage={null}
      />
    );
    // The print header stamps the current time — normalize it out
    // so the comparison is about structure, not the clock.
    const normalized = html.replace(/Printed [^·]+/, "Printed <time> ");
    expect(normalized).toMatchSnapshot();
  });
});
