import { MongoClient, Db } from "mongodb";
import { env } from "./env";

// Module-level references for reusable MongoDB connection
let client: MongoClient | null = null;
let db: Db | null = null;

/**
 * Connects to MongoDB using the official Native Node.js Driver.
 * Ensures the connection succeeds before the server starts accepting requests.
 */
export const connectToDatabase = async (): Promise<Db> => {
  if (db && client) {
    return db;
  }

  if (!env.MONGODB_URI) {
    throw new Error(
      "MONGODB_URI is not defined in environment variables. Please check your .env file."
    );
  }

  try {
    client = new MongoClient(env.MONGODB_URI);
    await client.connect();
    db = client.db(env.MONGODB_DB);

    // Verify connection by issuing a ping command
    await db.command({ ping: 1 });
    console.log(`Successfully connected to MongoDB database: "${env.MONGODB_DB}"`);

    return db;
  } catch (error) {
    console.error("MongoDB connection failed:", error);
    client = null;
    db = null;
    throw error;
  }
};

/**
 * Returns the active MongoDB database instance.
 * Throws an error if connectToDatabase() has not been called yet.
 */
export const getDb = (): Db => {
  if (!db) {
    throw new Error(
      "Database not initialized. Ensure connectToDatabase() is called before getDb()."
    );
  }
  return db;
};

/**
 * Returns the active MongoClient instance.
 */
export const getMongoClient = (): MongoClient | null => {
  return client;
};

/**
 * Checks actual live connectivity to the MongoDB database.
 * Used by the /api/health endpoint.
 */
export const isDatabaseConnected = async (): Promise<boolean> => {
  if (!db) {
    return false;
  }

  try {
    await db.command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
};

/**
 * Gracefully closes the MongoDB connection.
 */
export const closeDatabase = async (): Promise<void> => {
  if (client) {
    await client.close();
    client = null;
    db = null;
    console.log("MongoDB connection closed.");
  }
};
