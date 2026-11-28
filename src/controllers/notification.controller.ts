import { Response, NextFunction } from "express";
import { AuthenticatedRequest } from "../middlewares/auth.middleware";
import { getDb } from "../config/db";
import { ObjectId } from "mongodb";
import { INotification } from "../types/notification";
import { ensureNotificationIndexes } from "../services/notification.service";

/**
 * GET /notifications
 * Retrieve paginated notifications for authenticated user
 */
export const getNotifications = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }

    await ensureNotificationIndexes();
    const db = getDb();

    const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit as string, 10) || 10));
    const skip = (page - 1) * limit;
    const filter = (req.query.filter as string)?.toUpperCase() || "ALL";

    const query: Record<string, unknown> = { userId: String(userId) };
    if (filter === "UNREAD") {
      query.isRead = false;
    } else if (filter === "READ") {
      query.isRead = true;
    }

    const collection = db.collection<INotification>("notifications");

    const [notifications, total, unreadCount] = await Promise.all([
      collection
        .find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
      collection.countDocuments(query),
      collection.countDocuments({ userId: String(userId), isRead: false }),
    ]);

    res.json({
      success: true,
      data: {
        notifications: notifications.map((n) => ({
          id: n._id?.toString() || n.notificationId,
          notificationId: n.notificationId,
          title: n.title,
          message: n.message,
          type: n.type,
          relatedTransactionId: n.relatedTransactionId,
          relatedLoanId: n.relatedLoanId,
          relatedAccountId: n.relatedAccountId,
          isRead: n.isRead,
          link: n.link,
          createdAt: n.createdAt,
        })),
        pagination: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit) || 1,
        },
        unreadCount,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /notifications/unread-count
 * Quick counter check for badge indicator
 */
export const getUnreadCount = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }

    const db = getDb();
    const count = await db
      .collection<INotification>("notifications")
      .countDocuments({ userId: String(userId), isRead: false });

    res.json({
      success: true,
      data: { unreadCount: count },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /notifications/:id/read
 * Mark a single notification as read
 */
export const markNotificationAsRead = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user?.id;
    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;

    if (!userId) {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }

    const db = getDb();
    const query: Record<string, unknown> = { userId: String(userId) };

    if (ObjectId.isValid(id)) {
      query.$or = [{ _id: new ObjectId(id) }, { notificationId: id }];
    } else {
      query.notificationId = id;
    }

    const result = await db.collection<INotification>("notifications").updateOne(query, {
      $set: { isRead: true, updatedAt: new Date().toISOString() },
    });

    if (result.matchedCount === 0) {
      res.status(404).json({
        success: false,
        message: "Notification not found or access denied",
      });
      return;
    }

    const remainingUnread = await db
      .collection<INotification>("notifications")
      .countDocuments({ userId: String(userId), isRead: false });

    res.json({
      success: true,
      message: "Notification marked as read",
      data: { unreadCount: remainingUnread },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /notifications/read-all
 * Mark all notifications for the authenticated user as read
 */
export const markAllNotificationsAsRead = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }

    const db = getDb();
    await db.collection<INotification>("notifications").updateMany(
      { userId: String(userId), isRead: false },
      { $set: { isRead: true, updatedAt: new Date().toISOString() } }
    );

    res.json({
      success: true,
      message: "All notifications marked as read",
      data: { unreadCount: 0 },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /notifications/:id
 * Delete a notification with ownership validation
 */
export const deleteNotification = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user?.id;
    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;

    if (!userId) {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }

    const db = getDb();
    const query: Record<string, unknown> = { userId: String(userId) };

    if (ObjectId.isValid(id)) {
      query.$or = [{ _id: new ObjectId(id) }, { notificationId: id }];
    } else {
      query.notificationId = id;
    }

    const result = await db.collection<INotification>("notifications").deleteOne(query);

    if (result.deletedCount === 0) {
      res.status(404).json({
        success: false,
        message: "Notification not found or access denied",
      });
      return;
    }

    const remainingUnread = await db
      .collection<INotification>("notifications")
      .countDocuments({ userId: String(userId), isRead: false });

    res.json({
      success: true,
      message: "Notification deleted",
      data: { unreadCount: remainingUnread },
    });
  } catch (error) {
    next(error);
  }
};
