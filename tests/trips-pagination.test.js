import { describe, expect, test } from "vitest";
import request from "supertest";
import app from "../app.js";
import { getDb } from "../src/db/connect.js";

describe("GET /api/trips - pagination and search", () => {
  test("returns the first page with pagination metadata", async () => {
    const response = await request(app)
      .get("/api/trips")
      .query({ page: 1, limit: 3 });

    expect(response.status).toBe(200);
    expect(response.body).toHaveProperty("trips");
    expect(response.body).toHaveProperty("query");
    expect(response.body).toHaveProperty("pagination");
    expect(response.body.trips).toHaveLength(3);

    expect(response.body.pagination).toMatchObject({
      page: 1,
      limit: 3,
      hasPreviousPage: false,
    });

    expect(response.body.pagination.totalItems).toBeGreaterThan(3);
    expect(response.body.pagination.totalPages).toBe(
      Math.ceil(response.body.pagination.totalItems / 3),
    );
    expect(response.body.pagination.hasNextPage).toBe(true);
  });

  test("filters trips by region", async () => {
    const seededTrip = await getDb()
      .collection("trips")
      .findOne({ id: "alpine-panorama" });

    expect(seededTrip).not.toBeNull();

    const response = await request(app)
      .get("/api/trips")
      .query({ region: seededTrip.region });

    expect(response.status).toBe(200);
    expect(response.body.trips.length).toBeGreaterThan(0);
    expect(response.body.query.region).toBe(seededTrip.region);

    expect(
      response.body.trips.every((trip) => trip.region === seededTrip.region),
    ).toBe(true);
  });

  test("filters trips by season", async () => {
    const seededTrip = await getDb()
      .collection("trips")
      .findOne({ id: "alpine-panorama" });

    expect(seededTrip).not.toBeNull();

    const response = await request(app)
      .get("/api/trips")
      .query({ season: seededTrip.bestSeason });

    expect(response.status).toBe(200);
    expect(response.body.trips.length).toBeGreaterThan(0);
    expect(response.body.query.season).toBe(seededTrip.bestSeason);

    expect(
      response.body.trips.every(
        (trip) => trip.bestSeason === seededTrip.bestSeason,
      ),
    ).toBe(true);
  });

  test("searches trips by keyword in their names", async () => {
    const seededTrip = await getDb()
      .collection("trips")
      .findOne({ id: "alpine-panorama" });

    expect(seededTrip).not.toBeNull();

    const keyword = seededTrip.name.split(" ")[0];

    const response = await request(app).get("/api/trips").query({ q: keyword });

    expect(response.status).toBe(200);
    expect(response.body.trips.length).toBeGreaterThan(0);
    expect(response.body.query.q).toBe(keyword);

    expect(
      response.body.trips.every((trip) =>
        `${trip.name} ${trip.description}`
          .toLowerCase()
          .includes(keyword.toLowerCase()),
      ),
    ).toBe(true);
  });

  test("returns no trips when the search has no matches", async () => {
    const response = await request(app)
      .get("/api/trips")
      .query({ q: "no-matching-trip-keyword-xyz987" });

    expect(response.status).toBe(200);
    expect(response.body.trips).toHaveLength(0);
    expect(response.body.pagination.totalItems).toBe(0);
    expect(response.body.pagination.totalPages).toBe(0);
    expect(response.body.pagination.hasNextPage).toBe(false);
    expect(response.body.pagination.hasPreviousPage).toBe(false);
  });

  test("returns fewer than the requested limit on a filtered page", async () => {
    const seededTrip = await getDb()
      .collection("trips")
      .findOne({ id: "alpine-panorama" });

    expect(seededTrip).not.toBeNull();

    const response = await request(app).get("/api/trips").query({
      region: seededTrip.region,
      page: 1,
      limit: 50,
    });

    expect(response.status).toBe(200);
    expect(response.body.trips.length).toBeGreaterThan(0);
    expect(response.body.trips.length).toBeLessThan(50);

    expect(response.body.pagination).toMatchObject({
      page: 1,
      limit: 50,
      hasNextPage: false,
      hasPreviousPage: false,
    });

    expect(response.body.pagination.totalItems).toBe(
      response.body.trips.length,
    );
  });
});
