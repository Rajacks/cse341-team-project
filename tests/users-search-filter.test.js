
import bcrypt from "bcryptjs";
import { describe, expect, test } from "vitest";
import request from "supertest";

import app from "../app.js";
import { createUser } from "../src/models/users.js";
import { getRoleByName } from "../src/models/roles.js";

const password = "TestPassword123!";

async function createAccount({
    displayName,
    username,
    email,
    roleName = "user",
}) {
    const role = await getRoleByName(roleName);

    if (!role) {
        throw new Error(`Missing test role: ${roleName}`);
    }

    const passwordHash = await bcrypt.hash(password, 4);

    return createUser({
        displayName,
        username,
        email: email ?? `${username}@example.com`,
        passwordHash,
        role: role._id,
    });
}

async function createAdminAgent() {
    await createAccount({
        displayName: "Search Test Admin",
        username: "searchtestadmin",
        roleName: "admin",
    });

    const agent = request.agent(app);
    const response = await agent.post("/login").type("form").send({
        identifier: "searchtestadmin",
        password,
    });

    expect(response.status).toBe(302);
    return agent;
}

describe("User administration search and filtering", () => {
    test("searches display names, usernames, and email addresses", async () => {
        const agent = await createAdminAgent();

        await createAccount({
            displayName: "Unique Display Person",
            username: "displayperson",
        });

        await createAccount({
            displayName: "Another Person",
            username: "uniqueusername",
        });

        await createAccount({
            displayName: "Email Person",
            username: "emailperson",
            email: "uniqueaddress@example.com",
        });

        const displayResponse = await agent.get(
            "/api/users?q=Unique%20Display",
        );
        const usernameResponse = await agent.get(
            "/api/users?q=uniqueusername",
        );
        const emailResponse = await agent.get(
            "/api/users?q=uniqueaddress",
        );

        expect(displayResponse.status).toBe(200);
        expect(displayResponse.body.users.map((user) => user.username))
            .toContain("displayperson");

        expect(usernameResponse.status).toBe(200);
        expect(usernameResponse.body.users.map((user) => user.username))
            .toContain("uniqueusername");

        expect(emailResponse.status).toBe(200);
        expect(emailResponse.body.users.map((user) => user.username))
            .toContain("emailperson");
    });

    test("returns no users and correct metadata when a search has no matches", async () => {
        const agent = await createAdminAgent();

        await createAccount({
            displayName: "Existing Search Person",
            username: "existingsearchperson",
        });

        const response = await agent.get(
            "/api/users?q=NoMatchingUserExists",
        );

        expect(response.status).toBe(200);
        expect(response.body.users).toEqual([]);
        expect(response.body.page).toBe(1);
        expect(response.body.totalItems).toBe(0);
        expect(response.body.totalPages).toBe(0);
        expect(response.body.hasNextPage).toBe(false);
        expect(response.body.hasPreviousPage).toBe(false);
    });

    test("filters users by role", async () => {
        const agent = await createAdminAgent();

        await createAccount({
            displayName: "Regular Filter Person",
            username: "regularfilterperson",
            roleName: "user",
        });

        await createAccount({
            displayName: "Admin Filter Person",
            username: "adminfilterperson",
            roleName: "admin",
        });

        const response = await agent.get("/api/users?role=admin");

        expect(response.status).toBe(200);
        expect(response.body.users.length).toBeGreaterThan(0);
        expect(response.body.users.every((user) => user.role === "admin"))
            .toBe(true);
        expect(response.body.users.map((user) => user.username))
            .toContain("adminfilterperson");
        expect(response.body.users.map((user) => user.username))
            .not.toContain("regularfilterperson");
    });

    test("combines keyword search and role filtering", async () => {
        const agent = await createAdminAgent();

        await createAccount({
            displayName: "Matching Regular Person",
            username: "matchingregular",
            roleName: "user",
        });

        await createAccount({
            displayName: "Matching Admin Person",
            username: "matchingadmin",
            roleName: "admin",
        });

        await createAccount({
            displayName: "Unrelated Admin Person",
            username: "unrelatedadmin",
            roleName: "admin",
        });

        const response = await agent.get(
            "/api/users?q=Matching&role=admin",
        );

        expect(response.status).toBe(200);
        expect(response.body.users.map((user) => user.username))
            .toEqual(["matchingadmin"]);
        expect(response.body.totalItems).toBe(1);
        expect(response.body.totalPages).toBe(1);
    });

    test("calculates pagination metadata from filtered results", async () => {
        const agent = await createAdminAgent();

        for (let index = 1; index <= 12; index += 1) {
            await createAccount({
                displayName: `Filtered Person ${index}`,
                username: `filteredperson${String(index).padStart(2, "0")}`,
            });
        }

        const response = await agent.get(
            "/api/users?q=Filtered&limit=5&page=2",
        );

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(5);
        expect(response.body.page).toBe(2);
        expect(response.body.limit).toBe(5);
        expect(response.body.totalItems).toBe(12);
        expect(response.body.totalPages).toBe(3);
        expect(response.body.hasNextPage).toBe(true);
        expect(response.body.hasPreviousPage).toBe(true);
    });

    test.each([
        ["unknown role", "/api/users?role=manager"],
        ["overlong search", `/api/users?q=${"a".repeat(101)}`],
        ["duplicate search parameters", "/api/users?q=first&q=second"],
    ])(
        "rejects invalid search/filter parameter: %s",
        async (_description, url) => {
            const agent = await createAdminAgent();
            const response = await agent.get(url);

            expect(response.status).toBe(400);
            expect(response.body).toHaveProperty("message");
        },
    );
});
