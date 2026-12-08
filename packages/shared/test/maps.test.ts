import { describe, expect, it } from "vitest";
import {
  buildGoogleMapsUrl,
  isAllowedGoogleMapsUrl,
  isShortGoogleMapsUrl,
  parseGoogleMapsCoords,
} from "../src/crm/maps.ts";

describe("Google Maps URL helpers", () => {
  it("extracts pin coordinates (!3d/!4d) over viewport (@lat,lng)", () => {
    const url =
      "https://www.google.com/maps/place/Baner,+Pune/@18.559004,73.786764,15z/data=!3m1!4b1!4m6!3m5!1s0x3bc2becdc!8m2!3d18.564245!4d73.776857";
    expect(parseGoogleMapsCoords(url)).toEqual({
      latitude: 18.564245,
      longitude: 73.776857,
    });
  });

  it("extracts @lat,lng and ?q=lat,lng and plain coordinates", () => {
    expect(parseGoogleMapsCoords("https://www.google.com/maps/@19.07609,72.877426,17z")).toEqual({
      latitude: 19.07609,
      longitude: 72.877426,
    });
    expect(parseGoogleMapsCoords("https://maps.google.com/?q=12.971599,77.594566")).toEqual({
      latitude: 12.971599,
      longitude: 77.594566,
    });
    expect(parseGoogleMapsCoords("28.613939, 77.209021")).toEqual({
      latitude: 28.613939,
      longitude: 77.209021,
    });
  });

  it("rejects invalid coordinates or non-coordinate strings", () => {
    expect(parseGoogleMapsCoords("https://www.google.com/maps/place/Pune")).toBeNull();
    expect(parseGoogleMapsCoords("95.0, 72.0")).toBeNull();
  });

  it("identifies short and allowed Google Maps URLs", () => {
    expect(isShortGoogleMapsUrl("https://maps.app.goo.gl/abc123")).toBe(true);
    expect(isShortGoogleMapsUrl("https://www.google.com/maps/@18.5,73.8,15z")).toBe(false);
    expect(isAllowedGoogleMapsUrl("https://maps.app.goo.gl/abc123")).toBe(true);
    expect(isAllowedGoogleMapsUrl("http://169.254.169.254/latest/meta-data")).toBe(false);
  });

  it("builds a Google Maps link when coordinates are valid", () => {
    expect(buildGoogleMapsUrl(18.52043, 73.856744)).toBe(
      "https://www.google.com/maps?q=18.52043,73.856744",
    );
    expect(buildGoogleMapsUrl(null, 73.856744)).toBeNull();
  });
});
