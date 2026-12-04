import mongoose from "mongoose";

import { getRoleByName } from "../models/roles.js";


import {
  getUsersPageSafe,
  getUserByIdSafe,
  updateUserProfile,
  deleteUserById,
} from "../models/users.js";

// Convert a database user into a safe API response.
const toSafeUser = (user) => ({
  id: user._id.toString(),
  displayName: user.displayName,
  username: user.username,
  email: user.email,
  role: user.role?.name ?? user.role,
});

// Check whether the signed-in user can manage a target account.
const canManageUser = (sessionUser, targetId) => (
  sessionUser.role === "admin" ||
  sessionUser.id === targetId
);

// Return all users to administrators and only the current user to others.
// Return paginated users to administrators and only the current user to others.

export const getUsersApi = async (req, res) => {
  try {
    if (req.session.user.role === "admin") {
      const { page: pageParam, limit: limitParam, q, role } = req.query;
      const page = Number(pageParam ?? 1);
      const limit = Number(limitParam ?? 10);

      if (
        !Number.isSafeInteger(page) ||
        page < 1 ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 50
      ) {
        return res.status(400).json({
          message: "Page must be a positive integer and limit must be between 1 and 50.",
        });
      }

      if (
        (q !== undefined && typeof q !== "string") ||
        (role !== undefined && typeof role !== "string")
      ) {
        return res.status(400).json({
          message: "Search and role parameters must be strings.",
        });
      }

      const search = (q ?? "").trim();

      if (search.length > 100) {
        return res.status(400).json({
          message: "Search must not exceed 100 characters.",
        });
      }

      const roleName = (role ?? "").trim().toLowerCase();

      if (roleName && !["admin", "user"].includes(roleName)) {
        return res.status(400).json({
          message: "Role must be either admin or user.",
        });
      }

      let roleId;

      if (roleName) {
        const roleDocument = await getRoleByName(roleName);

        if (!roleDocument) {
          return res.status(400).json({
            message: "The requested role does not exist.",
          });
        }

        roleId = roleDocument._id;
      }

      const { users, totalItems } = await getUsersPageSafe({
        page,
        limit,
        q: search,
        roleId,
      });

      const totalPages = Math.ceil(totalItems / limit);

      return res.status(200).json({
        users: users.map(toSafeUser),
        page,
        limit,
        totalItems,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1 && totalPages > 0,
      });
    }

    const user = await getUserByIdSafe(req.session.user.id);

    if (!user) {
      return res.status(404).json({ message: "User not found." });
    }

    return res.status(200).json([toSafeUser(user)]);
  } catch (error) {
    console.error("Error retrieving users:", error);
    return res.status(500).json({ message: "Unable to retrieve users." });
  }
};


export const updateUserApi = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid user ID." });
    }

    if (!canManageUser(req.session.user, id)) {
      return res.status(403).json({
        message: "You do not have permission to update this user.",
      });
    }

    const body = req.body ?? {};
    const allowedFields = ["displayName", "username", "email"];
    const suppliedFields = Object.keys(body);

    if (
      suppliedFields.length === 0 ||
      suppliedFields.some((field) => !allowedFields.includes(field))
    ) {
      return res.status(400).json({
        message: "Only displayName, username, and email may be updated.",
      });
    }

    const updates = {};

    for (const field of allowedFields) {
      if (Object.hasOwn(body, field)) {
        if (typeof body[field] !== "string" || !body[field].trim()) {
          return res.status(400).json({
            message: `${field} must be a non-empty string.`,
          });
        }

        updates[field] = body[field].trim();
      }
    }

    if (updates.username) {
      updates.username = updates.username.toLowerCase();
    }

    if (updates.email) {
      updates.email = updates.email.toLowerCase();
    }

    const user = await updateUserProfile(id, updates);

    if (!user) {
      return res.status(404).json({ message: "User not found." });
    }

    return res.status(200).json(toSafeUser(user));
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        message: "That username or email is already in use.",
      });
    }

    if (error.name === "ValidationError" || error.name === "CastError") {
      return res.status(400).json({ message: "Invalid user information." });
    }

    console.error("Error updating user:", error);
    return res.status(500).json({ message: "Unable to update user." });
  }
};

// Delete the current user's account or an account targeted by an admin.
export const deleteUserApi = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid user ID." });
    }

    if (!canManageUser(req.session.user, id)) {
      return res.status(403).json({
        message: "You do not have permission to delete this user.",
      });
    }

    const user = await deleteUserById(id);

    if (!user) {
      return res.status(404).json({ message: "User not found." });
    }

    if (req.session.user.id === id) {
      return req.session.destroy((error) => {
        if (error) {
          console.error("Error ending deleted user's session:", error);
          return res.status(500).json({
            message: "Account deleted, but unable to end the session.",
          });
        }

        res.clearCookie("connect.sid");
        return res.status(200).json({
          message: "Account deleted successfully.",
          signedOut: true,
        });
      });
    }

    return res.status(200).json({ message: "User deleted successfully." });
  } catch (error) {
    console.error("Error deleting user:", error);
    return res.status(500).json({ message: "Unable to delete user." });
  }
};
