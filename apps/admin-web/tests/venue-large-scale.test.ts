import { describe, expect, it } from "vitest";
import { fitViewport, focusViewport, zoomViewport } from "../src/venue-viewport";
import { isLargeVenueCanvas, maxZoomForRoom, VENUE_MAX_ATTENDANCE, VENUE_MAX_OBJECTS, VENUE_MAX_ROOM_METERS } from "../src/venue/venue-scale";

describe("large venue scale helpers", () => {
  it("scales maximum zoom proportionally for large hotel halls and arenas", () => {
    expect(maxZoomForRoom(18, 12.5)).toBe(8);
    expect(maxZoomForRoom(60, 40)).toBe(15);
    expect(maxZoomForRoom(160, 120)).toBe(40);
    expect(maxZoomForRoom(400, 400)).toBe(48);
  });

  it("supports custom maxZoom upper bound in zoomViewport and focusViewport", () => {
    const stadiumFit = fitViewport(200, 150);
    const zoomed = zoomViewport(stadiumFit, stadiumFit, { x: 100, z: 75 }, 999, maxZoomForRoom(200, 150));
    expect(Math.round(stadiumFit.width / zoomed.width)).toBe(48);

    const focused = focusViewport(stadiumFit, { minX: 99, maxX: 101, minZ: 74, maxZ: 76 }, 0, 48);
    expect(stadiumFit.width / focused.width).toBeGreaterThan(8);
  });

  it("activates large venue navigation above hotel ballroom threshold and defines capacity bounds", () => {
    expect(isLargeVenueCanvas(18, 12.5, 6)).toBe(false);
    expect(isLargeVenueCanvas(32, 20, 4)).toBe(true);
    expect(isLargeVenueCanvas(18, 12.5, 25)).toBe(true);
    expect(VENUE_MAX_ROOM_METERS).toBe(400);
    expect(VENUE_MAX_OBJECTS).toBe(2000);
    expect(VENUE_MAX_ATTENDANCE).toBe(10000);
  });
});
