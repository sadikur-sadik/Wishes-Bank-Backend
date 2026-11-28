import { Request, Response, NextFunction } from "express";
import { verifyToken } from "../utils/jwt";
import { JwtPayload, UserRole, AccountStatus, IUser } from "../types/user";
import { getDb } from "../config/db";
import { ObjectId } from "mongodb";

export interface AuthenticatedRequest extends Request {
  user?: JwtPayload;
}

/**
 * Middleware to verify JWT from Authorization Bearer header
 * Validates token signature, expiration, and checks live user account status in database
 */
export const authenticate = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({
      success: false,
      message: "Authorization token missing or malformed",
    });
    return;
  }

  const token = authHeader.split(" ")[1];
  const decoded = verifyToken(token);

  if (!decoded) {
    res.status(401).json({
      success: false,
      message: "Invalid or expired authorization token",
    });
    return;
  }

  // Token-level claim check
  if (decoded.accountStatus !== AccountStatus.ACTIVE) {
    res.status(403).json({
      success: false,
      message: `Account is ${decoded.accountStatus}. Access denied.`,
    });
    return;
  }

  // Live database verification: ensures blocked/inactive accounts are immediately denied
  try {
    const db = getDb();
    let query: any = { _id: decoded.id };
    if (ObjectId.isValid(decoded.id)) {
      query = { _id: new ObjectId(decoded.id) };
    }
    const user = await db.collection<IUser>("users").findOne(query);

    if (!user) {
      res.status(401).json({
        success: false,
        message: "User account no longer exists. Access denied.",
      });
      return;
    }

    if (user.accountStatus !== AccountStatus.ACTIVE) {
      res.status(403).json({
        success: false,
        message: `Account is ${user.accountStatus}. Access denied.`,
      });
      return;
    }

    // Attach fresh verified user info from database
    req.user = {
      id: user._id.toString(),
      email: user.email,
      role: user.role,
      accountStatus: user.accountStatus,
    };
    next();
  } catch (err) {
    // If DB is temporarily unreachable during check, fallback to verified token claim
    req.user = decoded;
    next();
  }
};

/**
 * Role-based authorization guard
 */
export const requireRole = (...allowedRoles: UserRole[]) => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Unauthenticated",
      });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        success: false,
        message: `Forbidden: Requires one of [${allowedRoles.join(", ")}] permissions.`,
      });
      return;
    }

    next();
  };
};
