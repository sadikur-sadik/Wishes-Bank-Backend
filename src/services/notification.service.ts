import { getDb } from "../config/db";
import { INotification, NotificationType } from "../types/notification";
import { IUser, UserRole, AccountStatus } from "../types/user";

let indexesEnsured = false;

/**
 * Ensures indexes exist on the notifications collection
 */
export const ensureNotificationIndexes = async (): Promise<void> => {
  if (indexesEnsured) return;
  try {
    const db = getDb();
    const collection = db.collection<INotification>("notifications");
    await collection.createIndex({ userId: 1, createdAt: -1 });
    await collection.createIndex({ userId: 1, isRead: 1 });
    indexesEnsured = true;
  } catch (err) {
    console.error("Failed to ensure notification indexes:", err);
  }
};

interface CreateNotificationParams {
  userId: string;
  title: string;
  message: string;
  type: NotificationType;
  relatedTransactionId?: string;
  relatedLoanId?: string;
  relatedAccountId?: string;
  link?: string;
}

/**
 * Creates a notification for a specific user
 */
export const createNotification = async (
  params: CreateNotificationParams
): Promise<INotification | null> => {
  try {
    await ensureNotificationIndexes();
    const db = getDb();
    const nowIso = new Date().toISOString();
    const notificationId = `NOTIF-${Date.now().toString().slice(-6)}-${Math.floor(1000 + Math.random() * 9000)}`;

    const notif: INotification = {
      notificationId,
      userId: String(params.userId),
      title: params.title,
      message: params.message,
      type: params.type,
      relatedTransactionId: params.relatedTransactionId,
      relatedLoanId: params.relatedLoanId,
      relatedAccountId: params.relatedAccountId,
      isRead: false,
      link: params.link,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await db.collection<INotification>("notifications").insertOne(notif);
    return notif;
  } catch (err) {
    console.error("Error creating notification:", err);
    return null;
  }
};

/**
 * Broadcasts a notification to all active users with a specific role (e.g. all STAFF or all ADMIN)
 */
export const notifyRole = async (
  role: UserRole,
  params: Omit<CreateNotificationParams, "userId">
): Promise<void> => {
  try {
    await ensureNotificationIndexes();
    const db = getDb();
    const users = await db
      .collection<IUser>("users")
      .find({ role, accountStatus: AccountStatus.ACTIVE })
      .project({ _id: 1 })
      .toArray();

    if (!users || users.length === 0) return;

    const nowIso = new Date().toISOString();
    const notifications: INotification[] = users.map((u, idx) => ({
      notificationId: `NOTIF-${Date.now().toString().slice(-6)}-${Math.floor(1000 + Math.random() * 9000)}-${idx}`,
      userId: u._id.toString(),
      title: params.title,
      message: params.message,
      type: params.type,
      relatedTransactionId: params.relatedTransactionId,
      relatedLoanId: params.relatedLoanId,
      relatedAccountId: params.relatedAccountId,
      isRead: false,
      link: params.link,
      createdAt: nowIso,
      updatedAt: nowIso,
    }));

    await db.collection<INotification>("notifications").insertMany(notifications);
  } catch (err) {
    console.error(`Error notifying role ${role}:`, err);
  }
};
