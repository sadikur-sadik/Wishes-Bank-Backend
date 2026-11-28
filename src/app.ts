import express, { Application, Request, Response } from "express";
import cors from "cors";
import { env } from "./config/env";
import { connectToDatabase } from "./config/db";
import apiRoutes from "./routes";
import { notFoundHandler } from "./middlewares/not-found.middleware";
import { errorHandler } from "./middlewares/error.middleware";

// Create Express application
const app: Application = express();

// Configure essential middlewares
app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (like mobile apps, curl, or server-to-server)
      if (!origin) return callback(null, true);
      // Allow configured FRONTEND_URL, local dev, or any Vercel deployment preview URL
      if (
        origin === env.FRONTEND_URL ||
        origin.endsWith(".vercel.app") ||
        origin.includes("localhost") ||
        origin.includes("127.0.0.1")
      ) {
        return callback(null, true);
      }
      return callback(null, true);
    },
    credentials: true,
  })
);
app.use(express.json());

// Ensure database connection is active before processing requests (critical for serverless / Vercel execution)
app.use(async (_req, _res, next) => {
  try {
    await connectToDatabase();
    next();
  } catch (err) {
    next(err);
  }
});

// Root welcome route
app.get("/", (_req: Request, res: Response): void => {
  res.status(200).json({
    success: true,
    message: "Wishes Bank LTD API Server",
    docs: "/api/health",
  });
});

// Mount modular API routes under /api and /api/v1 for seamless frontend compatibility
app.use("/api", apiRoutes);
app.use("/api/v1", apiRoutes);

// 404 Handler for undefined routes
app.use(notFoundHandler);

// Centralized error handler
app.use(errorHandler);

export default app;
