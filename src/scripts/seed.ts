import { connectToDatabase, closeDatabase, getDb } from "../config/db";
import { IUser, UserRole, AccountStatus } from "../types/user";

/**
 * Standalone Admin Seed Script
 * Run with: npm run seed
 */
const seedAdmin = async () => {
  try {
    console.log("Connecting to database for seeding...");
    await connectToDatabase();
    const db = getDb();
    const usersCollection = db.collection<IUser>("users");

    // Ensure unique index on email
    await usersCollection.createIndex({ email: 1 }, { unique: true });

    const adminEmail = (process.env.ADMIN_EMAIL || "admin@wishesbank.com").toLowerCase().trim();
    const adminPassword = process.env.ADMIN_PASSWORD || "Admin1234!";

    const existingAdmin = await usersCollection.findOne({ email: adminEmail });

    if (existingAdmin) {
      console.log(`Admin account [${adminEmail}] already exists.`);
      await usersCollection.updateOne(
        { _id: existingAdmin._id },
        { $set: { password: adminPassword, role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE } }
      );
      console.log(`Admin credentials and permissions updated for [${adminEmail}].`);
    } else {
      const newAdmin: IUser = {
        fullName: "System Administrator",
        email: adminEmail,
        password: adminPassword, // Plain text per academic demo requirements
        role: UserRole.ADMIN,
        accountStatus: AccountStatus.ACTIVE,
        phoneNumber: "+1 (800) 555-0199",
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      await usersCollection.insertOne(newAdmin);
      console.log(`Created new Admin account: [${adminEmail}] / [${adminPassword}]`);
    }

    console.log("Seeding complete.");
  } catch (error) {
    console.error("Seeding failed:", error);
  } finally {
    await closeDatabase();
    process.exit(0);
  }
};

seedAdmin();
