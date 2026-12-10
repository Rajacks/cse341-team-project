import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { describe, expect, test } from "vitest";
import request from "supertest";

import app from "../app.js";
import { getDb } from "../src/db/connect.js";
import { createBooking, getBookingById } from "../src/models/bookings.js";
import Booking from "../src/models/schemas/booking.js";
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
  const schedules = await db
    .collection("schedules")
    .find({ tripId: trip.id })
    .sort({ id: 1 })
    .toArray();
  const standardClass = await db
    .collection("ticketClasses")
    .findOne({ class: "standard" });
  const premiumClass = await db
    .collection("ticketClasses")
    .findOne({ class: "premium" });

  expect(trip).not.toBeNull();
  expect(schedules.length).toBeGreaterThanOrEqual(2);
  expect(standardClass).not.toBeNull();
  expect(premiumClass).not.toBeNull();

  return {
    tripId: trip.id,
    scheduleId: schedules[0].id,
    alternateScheduleId: schedules[1].id,
    standardClass: standardClass.class,
    premiumClass: premiumClass.class,
  };
}

describe("Bookings API write endpoints", () => {
  test("unauthenticated POST, PATCH, and DELETE requests are rejected with 401", async () => {
    const fakeId = new mongoose.Types.ObjectId().toString();

    const postResponse = await request(app)
      .post("/api/bookings")
      .send({
        tripId: "alpine-panorama",
        scheduleId: 1,
        ticketClass: "standard",
        numTickets: 1,
      });

    expect(postResponse.status).toBe(401);
    expect(postResponse.body).toHaveProperty(
      "message",
      "Unauthorized. Please log in.",
    );

    const patchResponse = await request(app)
      .patch(`/api/bookings/${fakeId}`)
      .send({ numTickets: 2 });

    expect(patchResponse.status).toBe(401);
    expect(patchResponse.body).toHaveProperty(
      "message",
      "Unauthorized. Please log in.",
    );

    const deleteResponse = await request(app).delete(`/api/bookings/${fakeId}`);

    expect(deleteResponse.status).toBe(401);
    expect(deleteResponse.body).toHaveProperty(
      "message",
      "Unauthorized. Please log in.",
    );
  });

  test("POST /api/bookings creates a booking using seeded data and persists it in the test database", async () => {
    const { tripId, scheduleId, standardClass } =
      await getSeededBookingFixtures();

    const user = await createAccount({
      displayName: "Passenger One",
      username: "passengerone",
      email: "passengerone@example.com",
      roleName: "user",
    });

    const agent = await signIn(user);
    const response = await agent.post("/api/bookings").send({
      tripId,
      scheduleId,
      ticketClass: standardClass,
      numTickets: 2,
    });

    expect(response.status).toBe(201);
    expect(response.body).toHaveProperty("_id");
    expect(response.body.tripId).toBe(tripId);
    expect(response.body.scheduleId).toBe(scheduleId);
    expect(response.body.passengerName).toBe(user.displayName);
    expect(response.body.passengerEmail).toBe(user.email);
    expect(response.body.ticketClass).toBe(standardClass);
    expect(response.body.numTickets).toBe(2);
    expect(response.body).toHaveProperty("dateBooked");

    // Verify persisted state in temporary MongoDB database
    const savedBooking = await getBookingById(response.body._id);
    expect(savedBooking).not.toBeNull();
    expect(savedBooking.tripId).toBe(tripId);
    expect(savedBooking.scheduleId).toBe(scheduleId);
    expect(savedBooking.passengerEmail).toBe(user.email);
    expect(savedBooking.ticketClass).toBe(standardClass);
    expect(savedBooking.numTickets).toBe(2);
  });

  test("POST /api/bookings rejects invalid trip, schedule, ticketClass, or numTickets with 400 and saves nothing", async () => {
    const { tripId, scheduleId, standardClass } =
      await getSeededBookingFixtures();

    const user = await createAccount({
      displayName: "Passenger One",
      username: "passengerone",
      email: "passengerone@example.com",
      roleName: "user",
    });

    const agent = await signIn(user);

    const badTripRes = await agent.post("/api/bookings").send({
      tripId: "non-existent-trip",
      scheduleId,
      ticketClass: standardClass,
      numTickets: 1,
    });
    expect(badTripRes.status).toBe(400);

    const badScheduleRes = await agent.post("/api/bookings").send({
      tripId,
      scheduleId: 99999,
      ticketClass: standardClass,
      numTickets: 1,
    });
    expect(badScheduleRes.status).toBe(400);

    const badClassRes = await agent.post("/api/bookings").send({
      tripId,
      scheduleId,
      ticketClass: "luxury-invalid",
      numTickets: 1,
    });
    expect(badClassRes.status).toBe(400);

    const badTicketsRes = await agent.post("/api/bookings").send({
      tripId,
      scheduleId,
      ticketClass: standardClass,
      numTickets: 0,
    });
    expect(badTicketsRes.status).toBe(400);

    const countInDb = await Booking.countDocuments();
    expect(countInDb).toBe(0);
  });

  test("PATCH /api/bookings/:id allows a standard user to update their own booking and saves the change", async () => {
    const { tripId, scheduleId, alternateScheduleId, standardClass, premiumClass } =
      await getSeededBookingFixtures();

    const user = await createAccount({
      displayName: "Passenger One",
      username: "passengerone",
      email: "passengerone@example.com",
      roleName: "user",
    });

    const booking = await createBooking({
      tripId,
      scheduleId,
      passengerName: user.displayName,
      passengerEmail: user.email,
      ticketClass: standardClass,
      numTickets: 1,
    });

    const agent = await signIn(user);
    const response = await agent.patch(`/api/bookings/${booking._id}`).send({
      ticketClass: premiumClass,
      numTickets: 3,
      scheduleId: alternateScheduleId,
    });

    expect(response.status).toBe(200);
    expect(response.body.ticketClass).toBe(premiumClass);
    expect(response.body.numTickets).toBe(3);
    expect(response.body.scheduleId).toBe(alternateScheduleId);

    // Verify updated state in temporary database
    const updatedInDb = await getBookingById(booking._id);
    expect(updatedInDb.ticketClass).toBe(premiumClass);
    expect(updatedInDb.numTickets).toBe(3);
    expect(updatedInDb.scheduleId).toBe(alternateScheduleId);
  });

  test("PATCH /api/bookings/:id rejects updating another user's booking with 403 and leaves database unchanged", async () => {
    const { tripId, scheduleId, standardClass, premiumClass } =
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

    const otherBooking = await createBooking({
      tripId,
      scheduleId,
      passengerName: userB.displayName,
      passengerEmail: userB.email,
      ticketClass: standardClass,
      numTickets: 1,
    });

    const agent = await signIn(userA);
    const response = await agent.patch(`/api/bookings/${otherBooking._id}`).send({
      ticketClass: premiumClass,
      numTickets: 4,
    });

    expect(response.status).toBe(403);
    expect(response.body).toHaveProperty(
      "message",
      "Forbidden. You do not have access to this booking.",
    );

    // Confirm database record remained untouched
    const unchangedInDb = await getBookingById(otherBooking._id);
    expect(unchangedInDb.ticketClass).toBe(standardClass);
    expect(unchangedInDb.numTickets).toBe(1);
  });

  test("PATCH /api/bookings/:id allows an administrator to update another user's booking", async () => {
    const { tripId, scheduleId, standardClass, premiumClass } =
      await getSeededBookingFixtures();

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
      scheduleId,
      passengerName: user.displayName,
      passengerEmail: user.email,
      ticketClass: standardClass,
      numTickets: 1,
    });

    const agent = await signIn(admin);
    const response = await agent.patch(`/api/bookings/${userBooking._id}`).send({
      ticketClass: premiumClass,
      numTickets: 5,
    });

    expect(response.status).toBe(200);
    expect(response.body.ticketClass).toBe(premiumClass);
    expect(response.body.numTickets).toBe(5);

    const updatedInDb = await getBookingById(userBooking._id);
    expect(updatedInDb.ticketClass).toBe(premiumClass);
    expect(updatedInDb.numTickets).toBe(5);
  });

  test("PATCH /api/bookings/:id returns 404 for missing booking ID and 400 for invalid update payload", async () => {
    const { tripId, scheduleId, standardClass } =
      await getSeededBookingFixtures();

    const admin = await createAccount({
      displayName: "Bookings Admin",
      username: "bookingsadmin",
      email: "bookingsadmin@example.com",
      roleName: "admin",
    });

    const booking = await createBooking({
      tripId,
      scheduleId,
      passengerName: admin.displayName,
      passengerEmail: admin.email,
      ticketClass: standardClass,
      numTickets: 1,
    });

    const agent = await signIn(admin);
    const missingId = new mongoose.Types.ObjectId().toString();

    const notFoundRes = await agent
      .patch(`/api/bookings/${missingId}`)
      .send({ numTickets: 2 });
    expect(notFoundRes.status).toBe(404);

    const badPayloadRes = await agent
      .patch(`/api/bookings/${booking._id}`)
      .send({ passengerEmail: "hijack@example.com" });
    expect(badPayloadRes.status).toBe(400);
  });

  test("DELETE /api/bookings/:id allows a standard user to delete their own booking and removes it from the database", async () => {
    const { tripId, scheduleId, standardClass } =
      await getSeededBookingFixtures();

    const user = await createAccount({
      displayName: "Passenger One",
      username: "passengerone",
      email: "passengerone@example.com",
      roleName: "user",
    });

    const booking = await createBooking({
      tripId,
      scheduleId,
      passengerName: user.displayName,
      passengerEmail: user.email,
      ticketClass: standardClass,
      numTickets: 2,
    });

    const agent = await signIn(user);
    const response = await agent.delete(`/api/bookings/${booking._id}`);

    expect(response.status).toBe(200);
    expect(response.body).toHaveProperty(
      "message",
      "Booking deleted successfully.",
    );

    // Verify booking was removed from temporary database
    const deletedInDb = await getBookingById(booking._id);
    expect(deletedInDb).toBeNull();
  });

  test("DELETE /api/bookings/:id rejects deleting another user's booking with 403 and keeps it in the database", async () => {
    const { tripId, scheduleId, standardClass } =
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

    const otherBooking = await createBooking({
      tripId,
      scheduleId,
      passengerName: userB.displayName,
      passengerEmail: userB.email,
      ticketClass: standardClass,
      numTickets: 1,
    });

    const agent = await signIn(userA);
    const response = await agent.delete(`/api/bookings/${otherBooking._id}`);

    expect(response.status).toBe(403);
    expect(response.body).toHaveProperty(
      "message",
      "Forbidden. You do not have access to this booking.",
    );

    // Confirm booking still exists in database
    const stillInDb = await getBookingById(otherBooking._id);
    expect(stillInDb).not.toBeNull();
  });

  test("DELETE /api/bookings/:id allows an administrator to delete another user's booking", async () => {
    const { tripId, scheduleId, standardClass } =
      await getSeededBookingFixtures();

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
      scheduleId,
      passengerName: user.displayName,
      passengerEmail: user.email,
      ticketClass: standardClass,
      numTickets: 2,
    });

    const agent = await signIn(admin);
    const response = await agent.delete(`/api/bookings/${userBooking._id}`);

    expect(response.status).toBe(200);
    expect(response.body).toHaveProperty(
      "message",
      "Booking deleted successfully.",
    );

    const deletedInDb = await getBookingById(userBooking._id);
    expect(deletedInDb).toBeNull();
  });

  test("DELETE /api/bookings/:id returns 404 when the booking ID does not exist", async () => {
    const admin = await createAccount({
      displayName: "Bookings Admin",
      username: "bookingsadmin",
      email: "bookingsadmin@example.com",
      roleName: "admin",
    });

    const agent = await signIn(admin);
    const missingId = new mongoose.Types.ObjectId().toString();
    const response = await agent.delete(`/api/bookings/${missingId}`);

    expect(response.status).toBe(404);
    expect(response.body).toHaveProperty("message", "Booking not found");
  });
});