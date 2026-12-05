import bcrypt from "bcryptjs";
import mongoose from "mongoose";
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

async function getSeededBookingFixtures() {
  const db = getDb();
  const trip = await db.collection("trips").findOne({ id: "alpine-panorama" });
  const standardClass = await db
    .collection("ticketClasses")
    .findOne({ class: "standard" });
  const premiumClass = await db
    .collection("ticketClasses")
    .findOne({ class: "premium" });

  expect(trip).not.toBeNull();
  expect(standardClass).not.toBeNull();
  expect(premiumClass).not.toBeNull();

  return {
    tripId: trip.id,
    standardClass: standardClass.class,
    premiumClass: premiumClass.class,
  };
}

describe("Bookings API read endpoints", () => {
  test("GET /api/bookings rejects unauthenticated requests with 401", async () => {
    const response = await request(app).get("/api/bookings");

    expect(response.status).toBe(401);
    expect(response.body).toHaveProperty(
      "message",
      "Unauthorized. Please log in.",
    );
  });

  test("GET /api/bookings/:id rejects unauthenticated requests with 401", async () => {
    const fakeId = new mongoose.Types.ObjectId().toString();
    const response = await request(app).get(`/api/bookings/${fakeId}`);

    expect(response.status).toBe(401);
    expect(response.body).toHaveProperty(
      "message",
      "Unauthorized. Please log in.",
    );
  });

  test("GET /api/bookings returns only the signed-in standard user's bookings", async () => {
    const { tripId, standardClass, premiumClass } =
      await getSeededBookingFixtures();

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

    const ownBooking = await createBooking({
      tripId,
      passengerName: userA.displayName,
      passengerEmail: userA.email,
      ticketClass: standardClass,
      numTickets: 2,
    });

    await createBooking({
      tripId,
      passengerName: userB.displayName,
      passengerEmail: userB.email,
      ticketClass: premiumClass,
      numTickets: 1,
    });

    const agent = await signIn(userA);
    const response = await agent.get("/api/bookings");

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0]._id).toBe(ownBooking._id.toString());
    expect(response.body.data[0].tripId).toBe(tripId);
    expect(response.body.data[0].passengerName).toBe(userA.displayName);
    expect(response.body.data[0].passengerEmail).toBe(userA.email);
    expect(response.body.data[0].ticketClass).toBe(standardClass);
    expect(response.body.data[0].numTickets).toBe(2);
    expect(response.body.data[0]).toHaveProperty("dateBooked");
    expect(response.body.pagination.totalItems).toBe(1);
    expect(response.body.pagination.totalPages).toBe(1);
  });

  test("GET /api/bookings returns all users' bookings for an administrator", async () => {
    const { tripId, standardClass, premiumClass } =
      await getSeededBookingFixtures();

    const admin = await createAccount({
      displayName: "Bookings Admin",
      username: "bookingsadmin",
      email: "bookingsadmin@example.com",
      roleName: "admin",
    });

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

    const bookingA = await createBooking({
      tripId,
      passengerName: userA.displayName,
      passengerEmail: userA.email,
      ticketClass: standardClass,
      numTickets: 1,
    });

    const bookingB = await createBooking({
      tripId,
      passengerName: userB.displayName,
      passengerEmail: userB.email,
      ticketClass: premiumClass,
      numTickets: 3,
    });

    const agent = await signIn(admin);
    const response = await agent.get("/api/bookings");

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(2);
    expect(response.body.pagination.totalItems).toBe(2);
    expect(response.body.pagination.page).toBe(1);
    expect(response.body.pagination.hasPreviousPage).toBe(false);

    const returnedIds = response.body.data.map((booking) => booking._id);
    expect(returnedIds).toContain(bookingA._id.toString());
    expect(returnedIds).toContain(bookingB._id.toString());
  });

  test("GET /api/bookings/:id returns 200 for a standard user's own booking", async () => {
    const { tripId, standardClass } = await getSeededBookingFixtures();

    const user = await createAccount({
      displayName: "Passenger One",
      username: "passengerone",
      email: "passengerone@example.com",
      roleName: "user",
    });

    const ownBooking = await createBooking({
      tripId,
      passengerName: user.displayName,
      passengerEmail: user.email,
      ticketClass: standardClass,
      numTickets: 2,
    });

    const agent = await signIn(user);
    const response = await agent.get(`/api/bookings/${ownBooking._id}`);

    expect(response.status).toBe(200);
    expect(response.body._id).toBe(ownBooking._id.toString());
    expect(response.body.tripId).toBe(tripId);
    expect(response.body.passengerName).toBe(user.displayName);
    expect(response.body.passengerEmail).toBe(user.email);
    expect(response.body.ticketClass).toBe(standardClass);
    expect(response.body.numTickets).toBe(2);
  });

  test("GET /api/bookings/:id returns 403 when a standard user requests another user's booking", async () => {
    const { tripId, premiumClass } = await getSeededBookingFixtures();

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

    const otherBooking = await createBooking({
      tripId,
      passengerName: userB.displayName,
      passengerEmail: userB.email,
      ticketClass: premiumClass,
      numTickets: 1,
    });

    const agent = await signIn(userA);
    const response = await agent.get(`/api/bookings/${otherBooking._id}`);

    expect(response.status).toBe(403);
    expect(response.body).toHaveProperty(
      "message",
      "Forbidden. You do not have access to this booking.",
    );
  });

  test("GET /api/bookings/:id returns 200 when an administrator requests another user's booking", async () => {
    const { tripId, premiumClass } = await getSeededBookingFixtures();

    const admin = await createAccount({
      displayName: "Bookings Admin",
      username: "bookingsadmin",
      email: "bookingsadmin@example.com",
      roleName: "admin",
    });

    const user = await createAccount({
      displayName: "Passenger Two",
      username: "passengertwo",
      email: "passengertwo@example.com",
      roleName: "user",
    });

    const userBooking = await createBooking({
      tripId,
      passengerName: user.displayName,
      passengerEmail: user.email,
      ticketClass: premiumClass,
      numTickets: 4,
    });

    const agent = await signIn(admin);
    const response = await agent.get(`/api/bookings/${userBooking._id}`);

    expect(response.status).toBe(200);
    expect(response.body._id).toBe(userBooking._id.toString());
    expect(response.body.passengerEmail).toBe(user.email);
    expect(response.body.ticketClass).toBe(premiumClass);
    expect(response.body.numTickets).toBe(4);
  });

  test("GET /api/bookings/:id returns 404 when the booking ID does not exist", async () => {
    const admin = await createAccount({
      displayName: "Bookings Admin",
      username: "bookingsadmin",
      email: "bookingsadmin@example.com",
      roleName: "admin",
    });

    const missingId = new mongoose.Types.ObjectId().toString();
    const agent = await signIn(admin);
    const response = await agent.get(`/api/bookings/${missingId}`);

    expect(response.status).toBe(404);
    expect(response.body).toHaveProperty("message", "Booking not found");
  });
});