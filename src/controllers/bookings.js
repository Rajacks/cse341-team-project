import mongoose from "mongoose";

import { getDb } from "../db/connect.js";
import {
  createBooking,
  getPaginatedBookings,
  getBookingById,
  updateBookingById,
  deleteBookingById,
} from "../models/bookings.js";

const allowedSortFields = ["dateBooked", "passengerName", "ticketClass", "numTickets"];
const allowedOrders = ["asc", "desc"];
const allowedTicketClasses = ["standard", "premium", "first"];

const parsePositiveInteger = (value, defaultValue) => {
  if (value === undefined) {
    return defaultValue;
  }

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    return null;
  }

  return parsed;
};

const parseIsoDate = (value, endOfDay = false) => {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const suffix = endOfDay ? "T23:59:59.999Z" : "T00:00:00.000Z";
  const parsed = new Date(`${trimmed}${suffix}`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }

  return parsed;
};

// Return paginated and filtered bookings as JSON (filtered by user role)
export const getAllBookingsApi = async (req, res) => {
  try {
    if (!req.session || !req.session.user) {
      return res.status(401).json({ message: "Unauthorized. Please log in." });
    }

    const page = parsePositiveInteger(req.query.page, 1);
    const limit = parsePositiveInteger(req.query.limit, 10);

    if (!page) {
      return res.status(400).json({
        errors: [{ field: "page", message: "page must be a positive integer." }],
      });
    }

    if (!limit || limit > 50) {
      return res.status(400).json({
        errors: [{ field: "limit", message: "limit must be an integer between 1 and 50." }],
      });
    }

    const sort = req.query.sort || "dateBooked";
    if (!allowedSortFields.includes(sort)) {
      return res.status(400).json({
        errors: [
          {
            field: "sort",
            message: `sort must be one of: ${allowedSortFields.join(", ")}.`,
          },
        ],
      });
    }

    const orderParam = req.query.order ? req.query.order.toLowerCase() : "desc";
    if (!allowedOrders.includes(orderParam)) {
      return res.status(400).json({
        errors: [{ field: "order", message: "order must be 'asc' or 'desc'." }],
      });
    }

    const order = orderParam === "asc" ? 1 : -1;
    const user = req.session.user;

    // Build MongoDB filter object from validated parameters
    const filter = user.role === "admin" ? {} : { passengerEmail: user.email };
    const appliedQuery = {
      sort,
      order: orderParam,
    };

    // Ticket class filter
    if (req.query.ticketClass !== undefined && req.query.ticketClass !== "") {
      if (typeof req.query.ticketClass !== "string") {
        return res.status(400).json({
          errors: [{ field: "ticketClass", message: "ticketClass must be a string." }],
        });
      }

      const normalizedClass = req.query.ticketClass.trim().toLowerCase();
      if (!allowedTicketClasses.includes(normalizedClass)) {
        return res.status(400).json({
          errors: [
            {
              field: "ticketClass",
              message: `ticketClass must be one of: ${allowedTicketClasses.join(", ")}.`,
            },
          ],
        });
      }

      filter.ticketClass = new RegExp(`^${normalizedClass}$`, "i");
      appliedQuery.ticketClass = normalizedClass;
    }

    // Booking date range filter
    let parsedStartDate = null;
    let parsedEndDate = null;

    if (req.query.startDate !== undefined && req.query.startDate !== "") {
      parsedStartDate = parseIsoDate(req.query.startDate, false);
      if (!parsedStartDate) {
        return res.status(400).json({
          errors: [{ field: "startDate", message: "startDate must be a valid YYYY-MM-DD date." }],
        });
      }
      appliedQuery.startDate = req.query.startDate.trim();
    }

    if (req.query.endDate !== undefined && req.query.endDate !== "") {
      parsedEndDate = parseIsoDate(req.query.endDate, true);
      if (!parsedEndDate) {
        return res.status(400).json({
          errors: [{ field: "endDate", message: "endDate must be a valid YYYY-MM-DD date." }],
        });
      }
      appliedQuery.endDate = req.query.endDate.trim();
    }

    if (parsedStartDate && parsedEndDate && parsedStartDate > parsedEndDate) {
      return res.status(400).json({
        errors: [
          {
            field: "dateRange",
            message: "startDate cannot be after endDate.",
          },
        ],
      });
    }

    if (parsedStartDate || parsedEndDate) {
      filter.dateBooked = {};
      if (parsedStartDate) {
        filter.dateBooked.$gte = parsedStartDate;
      }
      if (parsedEndDate) {
        filter.dateBooked.$lte = parsedEndDate;
      }
    }

    const { bookings, totalItems } = await getPaginatedBookings({
      filter,
      page,
      limit,
      sort,
      order,
    });

    const totalPages = Math.ceil(totalItems / limit);

    return res.status(200).json({
      data: bookings,
      query: appliedQuery,
      pagination: {
        page,
        limit,
        totalItems,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    });
  } catch (error) {
    console.error("API Error fetching bookings:", error);
    return res.status(500).json({ message: "Error retrieving bookings" });
  }
};

// Return a single booking as JSON
export const getBookingByIdApi = async (req, res) => {
  try {
    if (!req.session || !req.session.user) {
      return res.status(401).json({ message: "Unauthorized. Please log in." });
    }

    const booking = await getBookingById(req.params.id);
    if (!booking) {
      return res.status(404).json({ message: "Booking not found" });
    }

    if (req.session.user.role !== "admin") {
      if (booking.passengerEmail !== req.session.user.email) {
        return res
          .status(403)
          .json({ message: "Forbidden. You do not have access to this booking." });
      }
    }

    return res.status(200).json(booking);
  } catch (error) {
    console.error("API Error fetching booking by ID:", error);
    return res.status(500).json({ message: "Error retrieving booking" });
  }
};

// Create a new booking as JSON
export const createBookingApi = async (req, res) => {
  try {
    if (!req.session || !req.session.user) {
      return res.status(401).json({ message: "Unauthorized. Please log in." });
    }

    const body = req.body ?? {};
    const db = getDb();
    const user = req.session.user;

    if (typeof body.tripId !== "string" || !body.tripId.trim()) {
      return res.status(400).json({ message: "tripId is required." });
    }
    const tripId = body.tripId.trim();

    const trip = await db.collection("trips").findOne({ id: tripId });
    if (!trip) {
      return res.status(400).json({ message: "Invalid tripId." });
    }

    const scheduleId = parsePositiveInteger(body.scheduleId, null);
    if (!scheduleId) {
      return res.status(400).json({ message: "scheduleId must be a valid positive integer." });
    }

    const schedule = await db
      .collection("schedules")
      .findOne({ id: scheduleId, tripId });
    if (!schedule) {
      return res.status(400).json({ message: "Invalid scheduleId for the selected trip." });
    }

    if (typeof body.ticketClass !== "string" || !body.ticketClass.trim()) {
      return res.status(400).json({ message: "ticketClass is required." });
    }
    const ticketClass = body.ticketClass.trim().toLowerCase();

    const validTicketClass = await db
      .collection("ticketClasses")
      .findOne({ class: ticketClass });
    if (!validTicketClass) {
      return res.status(400).json({ message: "Invalid ticketClass." });
    }

    const numTickets = parsePositiveInteger(body.numTickets, 1);
    if (!numTickets || numTickets > 8) {
      return res.status(400).json({ message: "numTickets must be an integer between 1 and 8." });
    }

    let passengerName = user.displayName;
    if (body.passengerName !== undefined) {
      if (typeof body.passengerName !== "string" || !body.passengerName.trim()) {
        return res.status(400).json({ message: "passengerName must be a non-empty string." });
      }
      passengerName = body.passengerName.trim();
    }

    let passengerEmail = user.email;
    if (body.passengerEmail !== undefined) {
      if (typeof body.passengerEmail !== "string" || !body.passengerEmail.trim()) {
        return res.status(400).json({ message: "passengerEmail must be a non-empty string." });
      }
      const requestedEmail = body.passengerEmail.trim().toLowerCase();
      if (user.role !== "admin" && requestedEmail !== user.email.toLowerCase()) {
        return res.status(403).json({
          message: "Forbidden. Standard users can only create bookings for themselves.",
        });
      }
      passengerEmail = requestedEmail;
    }

    const newBooking = await createBooking({
      tripId,
      scheduleId,
      passengerName,
      passengerEmail,
      ticketClass,
      numTickets,
    });

    return res.status(201).json(newBooking);
  } catch (error) {
    if (error.name === "ValidationError") {
      return res.status(400).json({ message: "Invalid booking data." });
    }
    console.error("API Error creating booking:", error);
    return res.status(500).json({ message: "Error creating booking" });
  }
};

// Update an existing booking as JSON
export const updateBookingApi = async (req, res) => {
  try {
    if (!req.session || !req.session.user) {
      return res.status(401).json({ message: "Unauthorized. Please log in." });
    }

    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid booking ID." });
    }

    const existingBooking = await getBookingById(id);
    if (!existingBooking) {
      return res.status(404).json({ message: "Booking not found" });
    }

    if (
      req.session.user.role !== "admin" &&
      existingBooking.passengerEmail !== req.session.user.email
    ) {
      return res
        .status(403)
        .json({ message: "Forbidden. You do not have access to this booking." });
    }

    const body = req.body ?? {};
    const allowedFields = ["ticketClass", "numTickets", "passengerName", "scheduleId"];
    const suppliedFields = Object.keys(body);

    if (
      suppliedFields.length === 0 ||
      suppliedFields.some((field) => !allowedFields.includes(field))
    ) {
      return res.status(400).json({
        message: "Only ticketClass, numTickets, passengerName, and scheduleId may be updated.",
      });
    }

    const db = getDb();
    const updates = {};

    if (Object.hasOwn(body, "ticketClass")) {
      if (typeof body.ticketClass !== "string" || !body.ticketClass.trim()) {
        return res.status(400).json({ message: "ticketClass must be a non-empty string." });
      }
      const normalizedClass = body.ticketClass.trim().toLowerCase();
      const validTicketClass = await db
        .collection("ticketClasses")
        .findOne({ class: normalizedClass });
      if (!validTicketClass) {
        return res.status(400).json({ message: "Invalid ticketClass." });
      }
      updates.ticketClass = normalizedClass;
    }

    if (Object.hasOwn(body, "numTickets")) {
      const parsedTickets = parsePositiveInteger(body.numTickets, null);
      if (!parsedTickets || parsedTickets > 8) {
        return res.status(400).json({ message: "numTickets must be an integer between 1 and 8." });
      }
      updates.numTickets = parsedTickets;
    }

    if (Object.hasOwn(body, "passengerName")) {
      if (typeof body.passengerName !== "string" || !body.passengerName.trim()) {
        return res.status(400).json({ message: "passengerName must be a non-empty string." });
      }
      updates.passengerName = body.passengerName.trim();
    }

    if (Object.hasOwn(body, "scheduleId")) {
      const parsedScheduleId = parsePositiveInteger(body.scheduleId, null);
      if (!parsedScheduleId) {
        return res.status(400).json({ message: "scheduleId must be a valid positive integer." });
      }
      const validSchedule = await db
        .collection("schedules")
        .findOne({ id: parsedScheduleId, tripId: existingBooking.tripId });
      if (!validSchedule) {
        return res.status(400).json({ message: "Invalid scheduleId for this booking's trip." });
      }
      updates.scheduleId = parsedScheduleId;
    }

    const updatedBooking = await updateBookingById(id, updates);
    return res.status(200).json(updatedBooking);
  } catch (error) {
    if (error.name === "ValidationError" || error.name === "CastError") {
      return res.status(400).json({ message: "Invalid booking update data." });
    }
    console.error("API Error updating booking:", error);
    return res.status(500).json({ message: "Error updating booking" });
  }
};

// Delete a booking as JSON
export const deleteBookingApi = async (req, res) => {
  try {
    if (!req.session || !req.session.user) {
      return res.status(401).json({ message: "Unauthorized. Please log in." });
    }

    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid booking ID." });
    }

    const existingBooking = await getBookingById(id);
    if (!existingBooking) {
      return res.status(404).json({ message: "Booking not found" });
    }

    if (
      req.session.user.role !== "admin" &&
      existingBooking.passengerEmail !== req.session.user.email
    ) {
      return res
        .status(403)
        .json({ message: "Forbidden. You do not have access to this booking." });
    }

    await deleteBookingById(id);
    return res.status(200).json({
      message: "Booking deleted successfully.",
      id,
    });
  } catch (error) {
    console.error("API Error deleting booking:", error);
    return res.status(500).json({ message: "Error deleting booking" });
  }
};