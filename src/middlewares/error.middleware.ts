import { Request, Response, NextFunction } from "express";

/**
 * Centralized Error-Handling Middleware
 * Catches all unhandled errors across the application.
 */
export const errorHandler = (
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
): void => {
  console.error("Unhandled Application Error:", err.message);

  res.status(500).json({
    success: false,
    message: err.message || "Internal Server Error",
  });
};
