import mongoose from "mongoose";
import userSchema from "./schemas/user.js";

const User = mongoose.models.User || mongoose.model("User", userSchema);

export default User;

// Find a user by email
export async function getUserByEmail(email) {
  return User.findOne({ email: email.toLowerCase() });
}

// Find a user by username
export async function getUserByUsername(username) {
  return User.findOne({ username: username.toLowerCase() });
}

// Find a user by ID
export async function getUserById(id) {
  return User.findById(id);
}

// Create a new user
export async function createUser(userData) {
  return User.create(userData);
}

// Get all users
export async function getAllUsers() {
  return User.find({}).populate("role", "name");
}

// Get all users without exposing password hashes.
export async function getAllUsersSafe() {
  return User.find({})
    .select("-passwordHash")
    .populate("role", "name");
}

// Update a user's permitted profile fields.
export async function updateUserProfile(id, updates) {
  return User.findByIdAndUpdate(id, updates, {
    returnDocument: "after",
    runValidators: true,
  })
    .select("-passwordHash")
    .populate("role", "name");
}

// Delete a user by ID.
export async function deleteUserById(id) {
  return User.findByIdAndDelete(id);
}


// Find one user without exposing the password hash.
export async function getUserByIdSafe(id) {
  return User.findById(id)
    .select("-passwordHash")
    .populate("role", "name");
}

// Get one safe, alphabetically sorted page of users.

/**
 * Get a safe, alphabetically sorted page of users,
 * with optional keyword search and role filtering.
 */
export async function getUsersPageSafe({
  page = 1,
  limit = 10,
  q = "",
  roleId,
} = {}) {
  const filter = {};

  if (q) {
    const escapedQuery = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const searchRegex = new RegExp(escapedQuery, "i");

    filter.$or = [
      { displayName: searchRegex },
      { username: searchRegex },
      { email: searchRegex },
    ];
  }

  if (roleId) {
    filter.role = roleId;
  }

  const [users, totalItems] = await Promise.all([
    User.find(filter)
      .select("-passwordHash")
      .populate("role", "name")
      .sort({ username: 1 })
      .skip((page - 1) * limit)
      .limit(limit),
    User.countDocuments(filter),
  ]);

  return { users, totalItems };
}
