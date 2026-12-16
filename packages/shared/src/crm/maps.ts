const GOOGLE_MAPS_HOSTS = new Set([
  "maps.app.goo.gl",
  "goo.gl",
  "maps.google.com",
  "www.google.com",
  "google.com",
  "maps.google.co.in",
  "www.google.co.in",
  "google.co.in",
]);

const SHORT_MAPS_HOSTS = new Set(["maps.app.goo.gl", "goo.gl"]);

function validCoords(lat: number, lng: number): { latitude: number; longitude: number } | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return {
    latitude: Number(lat.toFixed(6)),
    longitude: Number(lng.toFixed(6)),
  };
}

/**
 * Extracts latitude and longitude from a Google Maps URL (or plain "lat, lng" pair).
 * Prefers exact pin coordinates (`!3d...!4d...`) over viewport center (`@lat,lng`).
 */
export function parseGoogleMapsCoords(raw: string): { latitude: number; longitude: number } | null {
  const input = raw.trim();
  if (!input) return null;

  // 1. Exact pin coordinates inside Google Maps data parameter: !3d18.5204!4d73.8567
  const pinMatch = input.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (pinMatch) {
    const coords = validCoords(Number(pinMatch[1]), Number(pinMatch[2]));
    if (coords) return coords;
  }

  // 2. Query parameters: ?q=lat,lng, &query=lat,lng, ?ll=lat,lng, ?center=lat,lng
  try {
    const url = new URL(input);
    for (const key of ["q", "query", "ll", "center"]) {
      const val = url.searchParams.get(key);
      if (!val) continue;
      const m = val.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
      if (m) {
        const coords = validCoords(Number(m[1]), Number(m[2]));
        if (coords) return coords;
      }
    }
  } catch {
    // Not a full URL; fall through to pattern checks.
  }

  // 3. Viewport coordinates: /@18.5204,73.8567
  const atMatch = input.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (atMatch) {
    const coords = validCoords(Number(atMatch[1]), Number(atMatch[2]));
    if (coords) return coords;
  }

  // 4. Plain "lat, lng" pair pasted directly
  const plainMatch = input.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (plainMatch) {
    return validCoords(Number(plainMatch[1]), Number(plainMatch[2]));
  }

  return null;
}

/** True when the URL is a shortened Google Maps share link that needs server redirect resolution. */
export function isShortGoogleMapsUrl(raw: string): boolean {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    return SHORT_MAPS_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Allow-list check for server-side Google Maps URL resolution (prevents SSRF). */
export function isAllowedGoogleMapsUrl(raw: string): boolean {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    return GOOGLE_MAPS_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Builds a shareable Google Maps URL from coordinates, or null if either is missing. */
export function buildGoogleMapsUrl(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
): string | null {
  if (
    latitude === null ||
    latitude === undefined ||
    longitude === null ||
    longitude === undefined
  ) {
    return null;
  }
  const coords = validCoords(Number(latitude), Number(longitude));
  if (!coords) return null;
  return `https://www.google.com/maps?q=${coords.latitude},${coords.longitude}`;
}
