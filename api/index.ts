import app from "../src/app";
import { connectToDatabase } from "../src/config/db";

/**
 * Serverless Function entry point for Vercel deployment.
 * Handles incoming HTTP requests and delegates to the Express application.
 */
export default async function handler(req: any, res: any) {
  try {
    await connectToDatabase();
  } catch (err) {
    console.error("Vercel Serverless DB connection error:", err);
  }
  return app(req, res);
}
