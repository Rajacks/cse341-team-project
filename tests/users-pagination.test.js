import bcrypt from "bcryptjs";
import { describe, expect, test } from "vitest";
import request from "supertest";

import app from "../app.js";
import { createUser } from "../src/models/users.js";
import { getRoleByName } from "../src/models/roles.js";

const password = "TestPassword123!";

async function createAccount({ displayName, username, roleName = "user" }) {
  const role = await getRoleByName(roleName);

  if (!role) {
    throw new Error(`Missing test role: ${roleName}`);
  }

  const passwordHash = await bcrypt.hash(password, 4);

  return createUser({
    displayName,
    username,
    email: `${username}@example.com`,
    passwordHash,
    role: role._id,
  });
}

async function createAdminAgent() {
  await createAccount({
    displayName: "Pagination Admin",
    username: "paginationadmin",
    roleName: "admin",
  });

  const agent = request.agent(app);
  const response = await agent
    .post("/login")
    .type("form")
    .send({
      identifier: "paginationadmin",
      password,
    });

  expect(response.status).toBe(302);
  return agent;
}

describe("User administration pagination", () => {
  test("defaults to ten users sorted by username with safe fields and metadata", async () => {
    const agent = await createAdminAgent();

    for (let index = 12; index >= 1; index -= 1) {
      await createAccount({
        displayName: `Pagination User ${index}`,
        username: `pageuser${String(index).padStart(2, "0")}`,
      });
    }

    const response = await agent.get("/api/users");

    expect(response.status).toBe(200);
    expect(response.body.users).toHaveLength(10);
    expect(response.body.page).toBe(1);
    expect(response.body.limit).toBe(10);
    expect(response.body.totalItems).toBe(13);
    expect(response.body.totalPages).toBe(2);
    expect(response.body.hasNextPage).toBe(true);
    expect(response.body.hasPreviousPage).toBe(false);
    expect(response.body.users.map((user) => user.username)).toEqual(
      [...response.body.users.map((user) => user.username)].sort(),
    );
    expect(response.body.users.every((user) => !("passwordHash" in user))).toBe(true);
  });

  test("returns the requested page and correct navigation metadata", async () => {
    const agent = await createAdminAgent();

    for (let index = 1; index <= 12; index += 1) {
      await createAccount({
        displayName: `Pagination User ${index}`,
        username: `pageuser${String(index).padStart(2, "0")}`,
      });
    }

    const response = await agent.get("/api/users?page=2&limit=10");

    expect(response.status).toBe(200);
    expect(response.body.users).toHaveLength(3);
    expect(response.body.page).toBe(2);
    expect(response.body.limit).toBe(10);
    expect(response.body.totalItems).toBe(13);
    expect(response.body.totalPages).toBe(2);
    expect(response.body.hasNextPage).toBe(false);
    expect(response.body.hasPreviousPage).toBe(true);
  });

  test.each([
    ["page=0", "/api/users?page=0"],
    ["negative page", "/api/users?page=-1"],
    ["fractional page", "/api/users?page=1.5"],
    ["zero limit", "/api/users?limit=0"],
    ["limit above 50", "/api/users?limit=51"],
    ["fractional limit", "/api/users?limit=2.5"],
  ])("rejects invalid pagination parameter: %s", async (_description, url) => {
    const agent = await createAdminAgent();
    const response = await agent.get(url);

    expect(response.status).toBe(400);
    expect(response.body).toHaveProperty("message");
  });
});
