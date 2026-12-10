import bcrypt from "bcryptjs";
import { describe, expect, test } from "vitest";
import request from "supertest";
import app from "../app.js";
import { getDb } from "../src/db/connect.js";
import { createUser } from "../src/models/users.js";
import { getRoleByName } from "../src/models/roles.js";

const password = "TestPassword123!";

async function createAccount({ displayName, username, email, roleName }) {
  const role = await getRoleByName(roleName);

  if (!role) {
    throw new Error(`Missing test role: ${roleName}`);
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

  const response = await agent.post("/login").type("form").send({
    identifier: account.username,
    password,
  });

  expect(response.status).toBe(302);

  return agent;
}

const newTrip = {
  id: "test-created-trip",
  name: "Test Created Trip",
  description: "A newly created trip for API testing.",
  region: "central",
  startStation: "nagoya",
  endStation: "toyama",
  duration: "2 hours",
  distance: 50,
  highlights: ["Mountain views"],
  bestSeason: "spring",
  operatingMonths: [3, 4, 5],
};

describe("POST /api/trips", () => {
  test("allows an administrator to create a trip", async () => {
    const admin = await createAccount({
      displayName: "Test Admin",
      username: "testadmin",
      email: "testadmin@example.com",
      roleName: "admin",
    });

    const agent = await signIn(admin);

    const response = await agent.post("/api/trips").send(newTrip);

    expect(response.status).toBe(201);
    expect(response.body).toHaveProperty(
      "message",
      "Trip created successfully.",
    );
    expect(response.body.trip).toMatchObject(newTrip);

    const savedTrip = await getDb()
      .collection("trips")
      .findOne({ id: newTrip.id });

    expect(savedTrip).not.toBeNull();
    expect(savedTrip.name).toBe(newTrip.name);
  });

  test("rejects requests from unauthenticated users", async () => {
    const response = await request(app).post("/api/trips").send(newTrip);

    expect(response.status).toBe(401);
    expect(response.body).toHaveProperty("message");
  });

  test("rejects requests from regular users", async () => {
    const user = await createAccount({
      displayName: "Test User",
      username: "testuser",
      email: "testuser@example.com",
      roleName: "user",
    });

    const agent = await signIn(user);

    const response = await agent.post("/api/trips").send(newTrip);

    expect(response.status).toBe(403);
    expect(response.body).toHaveProperty("message");
  });

  test("rejects duplicate trip IDs", async () => {
    const admin = await createAccount({
      displayName: "Test Admin",
      username: "testadmin",
      email: "testadmin@example.com",
      roleName: "admin",
    });

    const agent = await signIn(admin);

    const existingTrip = await getDb()
      .collection("trips")
      .findOne({ id: "alpine-panorama" });

    expect(existingTrip).not.toBeNull();

    const response = await agent.post("/api/trips").send({
      ...newTrip,
      id: "alpine-panorama",
    });

    expect(response.status).toBe(409);
    expect(response.body).toHaveProperty(
      "message",
      "A trip with this ID already exists.",
    );
  });
});

describe("PATCH /api/trips/:id", () => {
  test("allows an administrator to update a trip", async () => {
    const admin = await createAccount({
      displayName: "Test Admin",
      username: "testadmin",
      email: "testadmin@example.com",
      roleName: "admin",
    });

    const agent = await signIn(admin);

    const response = await agent.patch("/api/trips/alpine-panorama").send({
      name: "Updated Alpine Panorama Express",
      distance: 350,
    });

    expect(response.status).toBe(200);
    expect(response.body).toHaveProperty(
      "message",
      "Trip updated successfully.",
    );
    expect(response.body.trip).toMatchObject({
      id: "alpine-panorama",
      name: "Updated Alpine Panorama Express",
      distance: 350,
    });

    const updatedTrip = await getDb()
      .collection("trips")
      .findOne({ id: "alpine-panorama" });

    expect(updatedTrip.name).toBe("Updated Alpine Panorama Express");
    expect(updatedTrip.distance).toBe(350);
  });

  test("rejects requests from unauthenticated users", async () => {
    const response = await request(app)
      .patch("/api/trips/alpine-panorama")
      .send({
        name: "Unauthorized Update",
      });

    expect(response.status).toBe(401);
    expect(response.body).toHaveProperty("message");
  });

  test("rejects requests from regular users", async () => {
    const user = await createAccount({
      displayName: "Test User",
      username: "testuser",
      email: "testuser@example.com",
      roleName: "user",
    });

    const agent = await signIn(user);

    const response = await agent.patch("/api/trips/alpine-panorama").send({
      name: "Unauthorized Update",
    });

    expect(response.status).toBe(403);
    expect(response.body).toHaveProperty("message");
  });

  test("returns 404 when the trip does not exist", async () => {
    const admin = await createAccount({
      displayName: "Test Admin",
      username: "testadmin",
      email: "testadmin@example.com",
      roleName: "admin",
    });

    const agent = await signIn(admin);

    const response = await agent.patch("/api/trips/nonexistent-trip").send({
      name: "Updated Trip",
    });

    expect(response.status).toBe(404);
    expect(response.body).toHaveProperty("message", "Trip not found.");
  });
});

describe("DELETE /api/trips/:id", () => {
  test("allows an administrator to delete a trip", async () => {
    const admin = await createAccount({
      displayName: "Test Admin",
      username: "testadmin",
      email: "testadmin@example.com",
      roleName: "admin",
    });

    const agent = await signIn(admin);

    const response = await agent.delete("/api/trips/alpine-panorama");

    expect(response.status).toBe(200);
    expect(response.body).toHaveProperty(
      "message",
      "Trip deleted successfully.",
    );

    const deletedTrip = await getDb()
      .collection("trips")
      .findOne({ id: "alpine-panorama" });

    expect(deletedTrip).toBeNull();
  });

  test("rejects requests from unauthenticated users", async () => {
    const response = await request(app).delete("/api/trips/alpine-panorama");

    expect(response.status).toBe(401);
    expect(response.body).toHaveProperty("message");
  });

  test("rejects requests from regular users", async () => {
    const user = await createAccount({
      displayName: "Test User",
      username: "testuser",
      email: "testuser@example.com",
      roleName: "user",
    });

    const agent = await signIn(user);

    const response = await agent.delete("/api/trips/alpine-panorama");

    expect(response.status).toBe(403);
    expect(response.body).toHaveProperty("message");
  });
});
