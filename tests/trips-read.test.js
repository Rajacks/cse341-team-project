import { describe, expect, test } from "vitest";
import request from "supertest";

import app from "../app.js";

describe("GET /api/trips", () => {
  test("returns a successful JSON response", async () => {
    const response = await request(app).get("/api/trips");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("application/json");
    expect(response.body).toHaveProperty("trips");
    expect(response.body.trips).toBeInstanceOf(Array);
  });

  test("returns the trips from the starter data", async () => {
    const response = await request(app).get("/api/trips");

    expect(response.status).toBe(200);
    expect(response.body.trips).toHaveLength(6);
    expect(response.body.trips).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "alpine-panorama",
          name: "Alpine Panorama Express",
          region: "central",
        }),
      ]),
    );
  });
});

test("returns a single trip by ID", async () => {
  const response = await request(app).get("/api/trips/alpine-panorama");

  expect(response.status).toBe(200);
  expect(response.body).toHaveProperty("trip");
  expect(response.body.trip).toMatchObject({
    id: "alpine-panorama",
    name: "Alpine Panorama Express",
    region: "central",
  });
});

test("returns 404 when the trip does not exist", async () => {
  const response = await request(app).get("/api/trips/nonexistent-trip");

  expect(response.status).toBe(404);
  expect(response.body).toHaveProperty("message", "Trip not found.");
});
