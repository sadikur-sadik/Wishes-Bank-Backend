import { Router, Request, Response, NextFunction } from "express";
import { isDatabaseConnected } from "../config/db";

const router = Router();

/**
 * Health Check API Endpoint
 * GET /api/health
 * Returns actual live database connectivity status.
 */
router.get("/health", async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const isConnected = await isDatabaseConnected();

    if (isConnected) {
      res.status(200).json({
        success: true,
        message: "Wishes Bank API is running",
        database: "connected",
      });
    } else {
      res.status(503).json({
        success: false,
        message: "Wishes Bank API is running, but database is disconnected",
        database: "disconnected",
      });
    }
  } catch (error) {
    next(error);
  }
});

export default router;
