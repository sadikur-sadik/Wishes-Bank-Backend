import express, { Application, Request, Response } from "express";
import cors from "cors";
import { env } from "./config/env";
import apiRoutes from "./routes";
import { notFoundHandler } from "./middlewares/not-found.middleware";
import { errorHandler } from "./middlewares/error.middleware";

// Create Express application
const app: Application = express();

// Configure essential middlewares
app.use(
  cors({
    origin: env.FRONTEND_URL,
    credentials: true,
  })
);
app.use(express.json());

// Root welcome route
app.get("/", (_req: Request, res: Response): void => {
  res.status(200).json({
    success: true,
    message: "Wishes Bank LTD API Server",
    docs: "/api/health",
  });
});

// Mount modular API routes under /api
app.use("/api", apiRoutes);

// 404 Handler for undefined routes
app.use(notFoundHandler);

// Centralized error handler
app.use(errorHandler);

export default app;
