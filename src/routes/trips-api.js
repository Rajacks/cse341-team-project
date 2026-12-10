import { Router } from "express";
import {
  getAllTrips,
  getTripById,
  createTrip,
  updateTrip,
  deleteTrip,
} from "../controllers/trips.js";
import { requireApiRole } from "../middleware/auth.js";

const router = Router();

// Public read endpoints.
router.get("/", getAllTrips);
router.get("/:id", getTripById);

// Administrator-only write endpoints.
router.post("/", requireApiRole("admin"), createTrip);
router.patch("/:id", requireApiRole("admin"), updateTrip);
router.delete("/:id", requireApiRole("admin"), deleteTrip);

export default router;
