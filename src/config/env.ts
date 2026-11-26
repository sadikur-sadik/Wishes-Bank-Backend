import dotenv from "dotenv";

// Load environment variables from .env file
dotenv.config();

/**
 * Application environment configuration
 */
export const env = {
  PORT: process.env.PORT ? parseInt(process.env.PORT, 10) : 5000,
  NODE_ENV: process.env.NODE_ENV || "development",
  MONGODB_URI: process.env.MONGODB_URI || "",
  MONGODB_DB: process.env.MONGODB_DB || process.env.DB_NAME || "WishesBank",
  FRONTEND_URL: process.env.FRONTEND_URL || process.env.CORS_ORIGIN || "http://localhost:3000",
};
