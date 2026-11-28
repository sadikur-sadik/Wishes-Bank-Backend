import { Request, Response, NextFunction } from "express";
import { ObjectId } from "mongodb";
import { getDb } from "../config/db";
import { IUser, SafeUser, UserRole, AccountStatus } from "../types/user";
import { generateToken } from "../utils/jwt";
import { AuthenticatedRequest } from "../middlewares/auth.middleware";
import { notifyRole } from "../services/notification.service";
import { NotificationType } from "../types/notification";

export const register = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { fullName, email, password, role, phoneNumber, profilePicture } = req.body;

    if (!fullName || !email || !password || !role) {
      res.status(400).json({
        success: false,
        message: "Missing required fields: fullName, email, password, role are required.",
      });
      return;
    }

    const normalizedEmail = String(email).toLowerCase().trim();

    // STRICT ROLE VALIDATION: ADMIN MUST NEVER BE ALLOWED FROM PUBLIC REGISTRATION
    if (role !== UserRole.CUSTOMER && role !== UserRole.STAFF) {
      res.status(400).json({
        success: false,
        message: "Invalid role selected. Only CUSTOMER or STAFF can register publicly.",
      });
      return;
    }

    const db = getDb();
    const usersCollection = db.collection<IUser>("users");

    // Check email uniqueness
    const existingUser = await usersCollection.findOne({ email: normalizedEmail });
    if (existingUser) {
      res.status(409).json({
        success: false,
        message: "An account with this email address already exists.",
      });
      return;
    }

    // Role-specific assignment
    // CUSTOMER -> ACTIVE
    // STAFF -> PENDING
    const isStaff = role === UserRole.STAFF;
    const accountStatus = isStaff ? AccountStatus.PENDING : AccountStatus.ACTIVE;

    const newUser: IUser = {
      fullName: String(fullName).trim(),
      email: normalizedEmail,
      password: String(password), // Plain text per academic demonstration constraints
      role: isStaff ? UserRole.STAFF : UserRole.CUSTOMER,
      accountStatus,
      phoneNumber: phoneNumber ? String(phoneNumber).trim() : undefined,
      profilePicture: profilePicture ? String(profilePicture).trim() : undefined,
      transactionPin: "1234",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await usersCollection.insertOne(newUser);
    const userId = result.insertedId.toString();

    const safeUser: SafeUser = {
      id: userId,
      fullName: newUser.fullName,
      email: newUser.email,
      role: newUser.role,
      accountStatus: newUser.accountStatus,
      phoneNumber: newUser.phoneNumber,
      profilePicture: newUser.profilePicture,
    };

    if (isStaff) {
      // Notify administrators of pending staff registration
      notifyRole(UserRole.ADMIN, {
        title: "New Staff Application Pending",
        message: `${safeUser.fullName} (${safeUser.email}) has registered and requires administrative approval.`,
        type: NotificationType.STAFF_ONBOARDING,
        link: "/dashboard/admin/staff",
      }).catch(console.error);

      res.status(201).json({
        success: true,
        message: "STAFF registration submitted successfully. Your account is pending administrative approval.",
        isPendingApproval: true,
        user: safeUser,
      });
      return;
    }

    // CUSTOMER -> Provide immediate token & access
    const token = generateToken({
      id: userId,
      email: safeUser.email,
      role: safeUser.role,
      accountStatus: safeUser.accountStatus,
    });

    res.status(201).json({
      success: true,
      message: "Customer account registered successfully.",
      token,
      user: safeUser,
    });
  } catch (error) {
    next(error);
  }
};

export const login = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      res.status(400).json({
        success: false,
        message: "Email and password are required.",
      });
      return;
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const db = getDb();
    const usersCollection = db.collection<IUser>("users");

    const user = await usersCollection.findOne({ email: normalizedEmail });

    if (!user || user.password !== String(password)) {
      res.status(401).json({
        success: false,
        message: "Invalid email or password.",
      });
      return;
    }

    // Check account status
    if (user.accountStatus === AccountStatus.PENDING) {
      res.status(403).json({
        success: false,
        message: "Your STAFF account is currently awaiting administrative approval.",
      });
      return;
    }

    if (user.accountStatus === AccountStatus.REJECTED) {
      res.status(403).json({
        success: false,
        message: "Your application was rejected by the administrator. Contact support.",
      });
      return;
    }

    if (user.accountStatus !== AccountStatus.ACTIVE) {
      res.status(403).json({
        success: false,
        message: `Account is ${user.accountStatus}. Please contact bank support.`,
      });
      return;
    }

    const userId = user._id.toString();
    const safeUser: SafeUser = {
      id: userId,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      accountStatus: user.accountStatus,
      phoneNumber: user.phoneNumber,
      profilePicture: user.profilePicture,
    };

    const token = generateToken({
      id: userId,
      email: user.email,
      role: user.role,
      accountStatus: user.accountStatus,
    });

    res.status(200).json({
      success: true,
      message: "Login successful.",
      token,
      user: safeUser,
    });
  } catch (error) {
    next(error);
  }
};

export const getMe = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: "Unauthenticated" });
      return;
    }

    const db = getDb();
    const usersCollection = db.collection<IUser>("users");

    const user = await usersCollection.findOne(
      { _id: new ObjectId(req.user.id) },
      { projection: { password: 0 } }
    );

    if (!user) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }

    const safeUser: SafeUser = {
      id: user._id.toString(),
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      accountStatus: user.accountStatus,
      phoneNumber: user.phoneNumber,
      profilePicture: user.profilePicture,
    };

    res.status(200).json({
      success: true,
      user: safeUser,
    });
  } catch (error) {
    next(error);
  }
};

export const updateProfile = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: "Unauthenticated" });
      return;
    }

    const { fullName, phoneNumber, profilePicture } = req.body;
    const db = getDb();
    const usersCollection = db.collection<IUser>("users");

    const updateFields: Partial<IUser> = {
      updatedAt: new Date(),
    };

    if (fullName) updateFields.fullName = String(fullName).trim();
    if (phoneNumber) updateFields.phoneNumber = String(phoneNumber).trim();
    if (profilePicture !== undefined) updateFields.profilePicture = String(profilePicture).trim();

    await usersCollection.updateOne(
      { _id: new ObjectId(req.user.id) },
      { $set: updateFields }
    );

    const updatedUser = await usersCollection.findOne(
      { _id: new ObjectId(req.user.id) },
      { projection: { password: 0 } }
    );

    if (!updatedUser) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }

    const safeUser: SafeUser = {
      id: updatedUser._id.toString(),
      fullName: updatedUser.fullName,
      email: updatedUser.email,
      role: updatedUser.role,
      accountStatus: updatedUser.accountStatus,
      phoneNumber: updatedUser.phoneNumber,
      profilePicture: updatedUser.profilePicture,
    };

    res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      user: safeUser,
    });
  } catch (error) {
    next(error);
  }
};
