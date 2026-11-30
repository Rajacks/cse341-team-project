
import bcrypt from "bcryptjs";

import {
  getUserByEmail,
  getUserByUsername,
  createUser,
} from "../models/users.js";

import { getRoleByName } from "../models/roles.js";

// Register a new user.
export const registerUser = async (req, res) => {
  try {
    const { displayName, username, email, password } = req.body;

    if (!displayName || !username || !email || !password) {
      return res.status(400).render("register", {
        title: "Register",
        error: "All fields are required.",
      });
    }

    if (typeof password !== "string" || password.length < 8) {
      return res.status(400).render("register", {
        title: "Register",
        error: "Password must contain at least 8 characters.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const normalizedUsername = username.trim().toLowerCase();

    if (!normalizedEmail || !normalizedUsername) {
      return res.status(400).render("register", {
        title: "Register",
        error: "Email and username are required.",
      });
    }

    const existingEmail = await getUserByEmail(normalizedEmail);

    if (existingEmail) {
      return res.status(409).render("register", {
        title: "Register",
        error: "Email is already registered.",
      });
    }

    const existingUsername = await getUserByUsername(normalizedUsername);

    if (existingUsername) {
      return res.status(409).render("register", {
        title: "Register",
        error: "Username is already taken.",
      });
    }

    const userRole = await getRoleByName("user");

    if (!userRole) {
      return res.status(500).render("register", {
        title: "Register",
        error: "User role is not configured.",
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    await createUser({
      displayName: displayName.trim(),
      username: normalizedUsername,
      email: normalizedEmail,
      passwordHash,
      role: userRole._id,
    });

    return res.redirect("/login?registered=true");
  } catch (error) {
    console.error("Registration error:", error);

    return res.status(500).render("register", {
      title: "Register",
      error: "Unable to register your account. Please try again.",
    });
  }
};

// Log in an existing user.
export const loginUser = async (req, res) => {
  console.log("\n========== LOGIN ATTEMPT ==========");
  console.log("POST /login received");
  console.log("Identifier received:", typeof req.body?.identifier === "string");
  console.log("Password received:", Boolean(req.body?.password));
  console.log("Session available:", Boolean(req.session));

  try {
    const { identifier, password } = req.body || {};

    if (
      typeof identifier !== "string" ||
      !identifier.trim() ||
      typeof password !== "string" ||
      !password
    ) {
      console.log("LOGIN FAILED: Missing identifier or password");

      return res.status(400).render("login", {
        title: "Login",
        error: "Username/email and password are required.",
        registered: false,
      });
    }

    const normalizedIdentifier = identifier.trim().toLowerCase();

    const user = normalizedIdentifier.includes("@")
      ? await getUserByEmail(normalizedIdentifier)
      : await getUserByUsername(normalizedIdentifier);

    if (!user) {
      console.log("LOGIN FAILED: User not found");

      return res.status(401).render("login", {
        title: "Login",
        error: "Invalid username/email or password.",
        registered: false,
      });
    }

    const passwordMatches = await bcrypt.compare(
      password,
      user.passwordHash
    );

    if (!passwordMatches) {
      console.log("LOGIN FAILED: Password does not match");

      return res.status(401).render("login", {
        title: "Login",
        error: "Invalid username/email or password.",
        registered: false,
      });
    }

    const populatedUser = await user.populate("role", "name");

    if (!populatedUser.role) {
      console.log("LOGIN FAILED: User role missing");

      return res.status(500).render("login", {
        title: "Login",
        error: "User role could not be verified.",
        registered: false,
      });
    }

    if (!req.session) {
      console.error("LOGIN FAILED: Session middleware unavailable");

      return res.status(500).render("login", {
        title: "Login",
        error: "Session is unavailable. Please try again.",
        registered: false,
      });
    }

    req.session.regenerate((error) => {
      if (error) {
        console.error("Session regeneration error:", error);

        return res.status(500).render("login", {
          title: "Login",
          error: "Unable to start your session. Please try again.",
          registered: false,
        });
      }

      req.session.user = {
        id: user._id.toString(),
        displayName: user.displayName,
        username: user.username,
        email: user.email,
        role: populatedUser.role.name,
      };

      console.log("LOGIN SUCCESS: Credentials verified");
      console.log("User role:", populatedUser.role.name);
      console.log("Saving session...");

      req.session.save((saveError) => {
        if (saveError) {
          console.error("Session save error:", saveError);

          return res.status(500).render("login", {
            title: "Login",
            error: "Unable to save your session. Please try again.",
            registered: false,
          });
        }

        console.log("SESSION SAVED SUCCESSFULLY");

        if (populatedUser.role.name === "admin") {
          console.log("Redirecting to admin dashboard");
          return res.redirect("/admin-dashboard");
        }

        console.log("Redirecting to user dashboard");
        return res.redirect("/dashboard");
      });
    });
  } catch (error) {
    console.error("Login error:", error);

    return res.status(500).render("login", {
      title: "Login",
      error: "Unable to log in. Please try again.",
      registered: false,
    });
  }
};

// Log out the current user.
export const logoutUser = (req, res) => {
  if (!req.session) {
    return res.redirect("/login");
  }

  req.session.destroy((error) => {
    if (error) {
      console.error("Logout error:", error);
      return res.status(500).send("Unable to log out.");
    }

    res.clearCookie("connect.sid");
    return res.redirect("/login");
  });
};
