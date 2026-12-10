import bcrypt from "bcryptjs";
import { describe, expect, test } from "vitest";
import request from "supertest";

import app from "../app.js";
import { getDb } from "../src/db/connect.js";
import { createBooking } from "../src/models/bookings.js";
import { getRoleByName } from "../src/models/roles.js";
import { createUser } from "../src/models/users.js";

const password = "TestPassword123!";

async function createAccount({ displayName, username, email, roleName }) {
  const role = await getRoleByName(roleName);

  if (!role) {
    throw new Error(`Missing seeded role: ${roleName}`);
  }

  const passwordHash = await bcrypt.hash(password, 4);

  const user = await createUser({
    displayName,
    username,
    email,
    passwordHash,
    role: role._id,
  });

  return {
    id: user._id.toString(),
    displayName,
    username,
    email,
    role: roleName,
  };
}

async function signIn(account) {
  const agent = request.agent(app);

  const response = await agent
    .post("/login")
    .type("form")
    .send({
      identifier: account.username,
      password,
    });

  expect(response.status).toBe(302);

  return agent;
}

async function getSeededFixtures() {
  const db = getDb();
  const trip = await db.collection("trips").findOne({ id: "alpine-panorama" });
  const standardClass = await db
    .collection("ticketClasses")
    .findOne({ class: "standard" });
  const premiumClass = await db
    .collection("ticketClasses")
    .findOne({ class: "premium" });
  const firstClass = await db
    .collection("ticketClasses")
    .findOne({ class: "first" });

  expect(trip).not.toBeNull();
  expect(standardClass).not.toBeNull();
  expect(premiumClass).not.toBeNull();
  expect(firstClass).not.toBeNull();

  return {
    tripId: trip.id,
    standardClass: standardClass.class,
    premiumClass: premiumClass.class,
    firstClass: firstClass.class,
  };
}

describe("Bookings API pagination, sorting, and filtering", () => {
  test("defaults to page 1, limit 10, sorted by dateBooked descending with accurate metadata", async () => {
    const { tripId, standardClass } = await getSeededFixtures();

    const admin = await createAccount({
      displayName: "Bookings Admin",
      username: "bookingsadmin",
      email: "bookingsadmin@example.com",
      roleName: "admin",
    });

    for (let day = 1; day <= 12; day += 1) {
      const paddedDay = String(day).padStart(2, "0");
      await createBooking({
        tripId,
        passengerName: `Passenger ${paddedDay}`,
        passengerEmail: `passenger${paddedDay}@example.com`,
        ticketClass: standardClass,
        numTickets: 1,
        dateBooked: new Date(`2026-03-${paddedDay}T12:00:00.000Z`),
      });
    }

    const agent = await signIn(admin);
    const response = await agent.get("/api/bookings");

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(10);
    expect(response.body.data[0].passengerName).toBe("Passenger 12");
    expect(response.body.data[9].passengerName).toBe("Passenger 03");
    expect(response.body.query).toEqual({
      sort: "dateBooked",
      order: "desc",
    });
    expect(response.body.pagination).toEqual({
      page: 1,
      limit: 10,
      totalItems: 12,
      totalPages: 2,
      hasNextPage: true,
      hasPreviousPage: false,
    });
  });

  test("returns requested pages with exact item slices and navigation flags", async () => {
    const { tripId, standardClass } = await getSeededFixtures();

    const admin = await createAccount({
      displayName: "Bookings Admin",
      username: "bookingsadmin",
      email: "bookingsadmin@example.com",
      roleName: "admin",
    });

    for (let day = 1; day <= 12; day += 1) {
      const paddedDay = String(day).padStart(2, "0");
      await createBooking({
        tripId,
        passengerName: `Passenger ${paddedDay}`,
        passengerEmail: `passenger${paddedDay}@example.com`,
        ticketClass: standardClass,
        numTickets: 1,
        dateBooked: new Date(`2026-03-${paddedDay}T12:00:00.000Z`),
      });
    }

    const agent = await signIn(admin);

    const page1 = await agent.get("/api/bookings?page=1&limit=5");
    expect(page1.status).toBe(200);
    expect(page1.body.data).toHaveLength(5);
    expect(page1.body.pagination).toEqual({
      page: 1,
      limit: 5,
      totalItems: 12,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: false,
    });

    const page2 = await agent.get("/api/bookings?page=2&limit=5");
    expect(page2.status).toBe(200);
    expect(page2.body.data).toHaveLength(5);
    expect(page2.body.pagination).toEqual({
      page: 2,
      limit: 5,
      totalItems: 12,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: true,
    });

    const page3 = await agent.get("/api/bookings?page=3&limit=5");
    expect(page3.status).toBe(200);
    expect(page3.body.data).toHaveLength(2);
    expect(page3.body.pagination).toEqual({
      page: 3,
      limit: 5,
      totalItems: 12,
      totalPages: 3,
      hasNextPage: false,
      hasPreviousPage: true,
    });

    const allIds = [
      ...page1.body.data,
      ...page2.body.data,
      ...page3.body.data,
    ].map((booking) => booking._id);
    expect(new Set(allIds).size).toBe(12);
  });

  test("supports sorting by numTickets ascending and passengerName descending", async () => {
    const { tripId, standardClass, premiumClass, firstClass } =
      await getSeededFixtures();

    const admin = await createAccount({
      displayName: "Bookings Admin",
      username: "bookingsadmin",
      email: "bookingsadmin@example.com",
      roleName: "admin",
    });

    await createBooking({
      tripId,
      passengerName: "Charlie",
      passengerEmail: "charlie@example.com",
      ticketClass: standardClass,
      numTickets: 4,
    });
    await createBooking({
      tripId,
      passengerName: "Alice",
      passengerEmail: "alice@example.com",
      ticketClass: premiumClass,
      numTickets: 1,
    });
    await createBooking({
      tripId,
      passengerName: "Bob",
      passengerEmail: "bob@example.com",
      ticketClass: firstClass,
      numTickets: 2,
    });

    const agent = await signIn(admin);

    const byTicketsAsc = await agent.get(
      "/api/bookings?sort=numTickets&order=asc",
    );
    expect(byTicketsAsc.status).toBe(200);
    expect(byTicketsAsc.body.query).toEqual({
      sort: "numTickets",
      order: "asc",
    });
    expect(byTicketsAsc.body.data.map((item) => item.numTickets)).toEqual([
      1, 2, 4,
    ]);

    const byNameDesc = await agent.get(
      "/api/bookings?sort=passengerName&order=desc",
    );
    expect(byNameDesc.status).toBe(200);
    expect(byNameDesc.body.query).toEqual({
      sort: "passengerName",
      order: "desc",
    });
    expect(byNameDesc.body.data.map((item) => item.passengerName)).toEqual([
      "Charlie",
      "Bob",
      "Alice",
    ]);
  });

  test("filters bookings by ticketClass case-insensitively and updates pagination totals", async () => {
    const { tripId, standardClass, premiumClass, firstClass } =
      await getSeededFixtures();

    const admin = await createAccount({
      displayName: "Bookings Admin",
      username: "bookingsadmin",
      email: "bookingsadmin@example.com",
      roleName: "admin",
    });

    await createBooking({
      tripId,
      passengerName: "Standard Rider",
      passengerEmail: "std@example.com",
      ticketClass: standardClass,
      numTickets: 1,
    });
    await createBooking({
      tripId,
      passengerName: "Premium Rider One",
      passengerEmail: "prem1@example.com",
      ticketClass: premiumClass,
      numTickets: 2,
    });
    await createBooking({
      tripId,
      passengerName: "Premium Rider Two",
      passengerEmail: "prem2@example.com",
      ticketClass: premiumClass,
      numTickets: 3,
    });
    await createBooking({
      tripId,
      passengerName: "First Rider",
      passengerEmail: "first@example.com",
      ticketClass: firstClass,
      numTickets: 1,
    });

    const agent = await signIn(admin);
    const response = await agent.get("/api/bookings?ticketClass=PREMIUM");

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(2);
    expect(
      response.body.data.every((item) => item.ticketClass === premiumClass),
    ).toBe(true);
    expect(response.body.query.ticketClass).toBe("premium");
    expect(response.body.pagination.totalItems).toBe(2);
    expect(response.body.pagination.totalPages).toBe(1);
  });

  test("filters bookings by date range and combines filters with pagination", async () => {
    const { tripId, standardClass, premiumClass } = await getSeededFixtures();

    const admin = await createAccount({
      displayName: "Bookings Admin",
      username: "bookingsadmin",
      email: "bookingsadmin@example.com",
      roleName: "admin",
    });

    await createBooking({
      tripId,
      passengerName: "Early Booking",
      passengerEmail: "early@example.com",
      ticketClass: premiumClass,
      numTickets: 1,
      dateBooked: new Date("2026-04-01T10:00:00.000Z"),
    });
    await createBooking({
      tripId,
      passengerName: "Mid Premium One",
      passengerEmail: "mid1@example.com",
      ticketClass: premiumClass,
      numTickets: 2,
      dateBooked: new Date("2026-04-10T10:00:00.000Z"),
    });
    await createBooking({
      tripId,
      passengerName: "Mid Standard",
      passengerEmail: "midstd@example.com",
      ticketClass: standardClass,
      numTickets: 1,
      dateBooked: new Date("2026-04-12T10:00:00.000Z"),
    });
    await createBooking({
      tripId,
      passengerName: "Mid Premium Two",
      passengerEmail: "mid2@example.com",
      ticketClass: premiumClass,
      numTickets: 3,
      dateBooked: new Date("2026-04-15T10:00:00.000Z"),
    });
    await createBooking({
      tripId,
      passengerName: "Late Booking",
      passengerEmail: "late@example.com",
      ticketClass: premiumClass,
      numTickets: 1,
      dateBooked: new Date("2026-04-25T10:00:00.000Z"),
    });

    const agent = await signIn(admin);

    const rangeOnly = await agent.get(
      "/api/bookings?startDate=2026-04-10&endDate=2026-04-15",
    );
    expect(rangeOnly.status).toBe(200);
    expect(rangeOnly.body.data).toHaveLength(3);
    expect(rangeOnly.body.query.startDate).toBe("2026-04-10");
    expect(rangeOnly.body.query.endDate).toBe("2026-04-15");

    const combined = await agent.get(
      "/api/bookings?ticketClass=premium&startDate=2026-04-10&endDate=2026-04-15&page=1&limit=1",
    );
    expect(combined.status).toBe(200);
    expect(combined.body.data).toHaveLength(1);
    expect(combined.body.data[0].passengerName).toBe("Mid Premium Two");
    expect(combined.body.pagination).toEqual({
      page: 1,
      limit: 1,
      totalItems: 2,
      totalPages: 2,
      hasNextPage: true,
      hasPreviousPage: false,
    });
  });

  test("scopes filtered and paginated results strictly to the signed-in standard user", async () => {
    const { tripId, standardClass, premiumClass } = await getSeededFixtures();

    const userA = await createAccount({
      displayName: "Passenger One",
      username: "passengerone",
      email: "passengerone@example.com",
      roleName: "user",
    });

    const userB = await createAccount({
      displayName: "Passenger Two",
      username: "passengertwo",
      email: "passengertwo@example.com",
      roleName: "user",
    });

    await createBooking({
      tripId,
      passengerName: userA.displayName,
      passengerEmail: userA.email,
      ticketClass: premiumClass,
      numTickets: 1,
      dateBooked: new Date("2026-05-01T10:00:00.000Z"),
    });
    await createBooking({
      tripId,
      passengerName: userA.displayName,
      passengerEmail: userA.email,
      ticketClass: premiumClass,
      numTickets: 2,
      dateBooked: new Date("2026-05-02T10:00:00.000Z"),
    });
    await createBooking({
      tripId,
      passengerName: userA.displayName,
      passengerEmail: userA.email,
      ticketClass: standardClass,
      numTickets: 1,
      dateBooked: new Date("2026-05-03T10:00:00.000Z"),
    });
    await createBooking({
      tripId,
      passengerName: userB.displayName,
      passengerEmail: userB.email,
      ticketClass: premiumClass,
      numTickets: 4,
      dateBooked: new Date("2026-05-04T10:00:00.000Z"),
    });

    const agent = await signIn(userA);
    const response = await agent.get(
      "/api/bookings?ticketClass=premium&page=1&limit=1",
    );

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0].passengerEmail).toBe(userA.email);
    expect(response.body.data[0].ticketClass).toBe(premiumClass);
    expect(response.body.pagination).toEqual({
      page: 1,
      limit: 1,
      totalItems: 2,
      totalPages: 2,
      hasNextPage: true,
      hasPreviousPage: false,
    });
  });

  test("rejects invalid pagination and sorting parameters with 400", async () => {
    const admin = await createAccount({
      displayName: "Bookings Admin",
      username: "bookingsadmin",
      email: "bookingsadmin@example.com",
      roleName: "admin",
    });

    const agent = await signIn(admin);

    const invalidCases = [
      { query: "page=0", field: "page" },
      { query: "page=-1", field: "page" },
      { query: "page=1.5", field: "page" },
      { query: "limit=0", field: "limit" },
      { query: "limit=51", field: "limit" },
      { query: "limit=2.5", field: "limit" },
      { query: "sort=invalidField", field: "sort" },
      { query: "order=sideways", field: "order" },
    ];

    for (const { query, field } of invalidCases) {
      const response = await agent.get(`/api/bookings?${query}`);
      expect(response.status).toBe(400);
      expect(response.body.errors[0].field).toBe(field);
    }
  });

  test("rejects invalid filter parameters and inverted date ranges with 400", async () => {
    const admin = await createAccount({
      displayName: "Bookings Admin",
      username: "bookingsadmin",
      email: "bookingsadmin@example.com",
      roleName: "admin",
    });

    const agent = await signIn(admin);

    const invalidCases = [
      { query: "ticketClass=vip", field: "ticketClass" },
      { query: "startDate=05-01-2026", field: "startDate" },
      { query: "endDate=2026-02-30", field: "endDate" },
      { query: "startDate=2026-06-10&endDate=2026-06-01", field: "dateRange" },
    ];

    for (const { query, field } of invalidCases) {
      const response = await agent.get(`/api/bookings?${query}`);
      expect(response.status).toBe(400);
      expect(response.body.errors[0].field).toBe(field);
    }
  });

  test("returns an empty list and zeroed pagination metadata when no bookings match filters", async () => {
    const { tripId, standardClass } = await getSeededFixtures();

    const admin = await createAccount({
      displayName: "Bookings Admin",
      username: "bookingsadmin",
      email: "bookingsadmin@example.com",
      roleName: "admin",
    });

    await createBooking({
      tripId,
      passengerName: "Standard Rider",
      passengerEmail: "std@example.com",
      ticketClass: standardClass,
      numTickets: 1,
      dateBooked: new Date("2026-04-10T10:00:00.000Z"),
    });

    const agent = await signIn(admin);
    const response = await agent.get(
      "/api/bookings?ticketClass=first&startDate=2026-06-01&endDate=2026-06-30",
    );

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([]);
    expect(response.body.query).toEqual({
      sort: "dateBooked",
      order: "desc",
      ticketClass: "first",
      startDate: "2026-06-01",
      endDate: "2026-06-30",
    });
    expect(response.body.pagination).toEqual({
      page: 1,
      limit: 10,
      totalItems: 0,
      totalPages: 0,
      hasNextPage: false,
      hasPreviousPage: false,
    });
  });
});