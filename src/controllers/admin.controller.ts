import { Response, NextFunction } from "express";
import { ObjectId } from "mongodb";
import { getDb } from "../config/db";
import { IUser, UserRole, AccountStatus } from "../types/user";
import {
  ITransaction,
  ILoan,
  TransactionType,
  TransactionStatus,
  LoanStatus,
} from "../types/customer";
import { IBankAccount, AccountType, BankAccountStatus } from "../types/account";
import {
  AdminOverviewStats,
  AdminRecentActivity,
  AdminAnalyticsData,
} from "../types/admin";
import { AuthenticatedRequest } from "../middlewares/auth.middleware";
import { createNotification, notifyRole } from "../services/notification.service";
import { NotificationType } from "../types/notification";

/**
 * 1. Admin Overview Statistics & Recent Queues
 */
export const getAdminOverview = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const db = getDb();
    const usersCol = db.collection<IUser>("users");
    const accountsCol = db.collection<IBankAccount>("accounts");
    const txCol = db.collection<ITransaction>("transactions");
    const loansCol = db.collection<ILoan>("loans");
    const flagsCol = db.collection("suspicious_flags");

    // Parallel counts & aggregations
    const [
      totalCustomers,
      totalAccounts,
      totalTransactions,
      pendingLoansCount,
      pendingStaffCount,
      flaggedCount,
      balanceAgg,
      depositAgg,
      withdrawalAgg,
    ] = await Promise.all([
      usersCol.countDocuments({ role: UserRole.CUSTOMER }),
      accountsCol.countDocuments(),
      txCol.countDocuments(),
      loansCol.countDocuments({ status: { $in: [LoanStatus.PENDING, LoanStatus.UNDER_REVIEW] } }),
      usersCol.countDocuments({ role: UserRole.STAFF, accountStatus: AccountStatus.PENDING }),
      flagsCol.countDocuments({ status: "PENDING_REVIEW" }),
      accountsCol.aggregate([{ $group: { _id: null, total: { $sum: "$availableBalance" } } }]).toArray(),
      txCol.aggregate([
        { $match: { type: TransactionType.DEPOSIT, status: TransactionStatus.COMPLETED } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ]).toArray(),
      txCol.aggregate([
        { $match: { type: TransactionType.WITHDRAWAL, status: TransactionStatus.COMPLETED } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ]).toArray(),
    ]);

    const stats: AdminOverviewStats = {
      totalCustomers,
      totalAccounts,
      totalBankBalance: balanceAgg[0]?.total || 0,
      totalDeposits: depositAgg[0]?.total || 0,
      totalWithdrawals: withdrawalAgg[0]?.total || 0,
      totalTransactions,
      pendingLoans: pendingLoansCount,
      pendingStaff: pendingStaffCount,
      flaggedTransactionsCount: flaggedCount,
    };

    // Recent activity queues
    const [recentTxDocs, recentCustDocs, pendingStaffDocs, pendingLoanDocs] = await Promise.all([
      txCol.find().sort({ createdAt: -1 }).limit(5).toArray(),
      usersCol.find({ role: UserRole.CUSTOMER }).sort({ createdAt: -1 }).limit(5).project({ password: 0 }).toArray(),
      usersCol.find({ role: UserRole.STAFF, accountStatus: AccountStatus.PENDING }).sort({ createdAt: -1 }).project({ password: 0 }).limit(5).toArray(),
      loansCol.find({ status: { $in: [LoanStatus.PENDING, LoanStatus.UNDER_REVIEW] } }).sort({ createdAt: -1 }).limit(5).toArray(),
    ]);

    const recentActivity: AdminRecentActivity = {
      recentTransactions: recentTxDocs.map((t) => ({
        id: t._id?.toString() || t.transactionId,
        transactionId: t.transactionId,
        accountNumber: t.accountNumber,
        type: t.type,
        amount: t.amount,
        status: t.status,
        date: t.createdAt ? new Date(t.createdAt).toISOString() : new Date().toISOString(),
      })),
      recentCustomers: recentCustDocs.map((c) => ({
        id: c._id.toString(),
        fullName: c.fullName,
        email: c.email,
        phoneNumber: c.phoneNumber,
        accountStatus: c.accountStatus,
        createdAt: c.createdAt ? new Date(c.createdAt).toISOString() : new Date().toISOString(),
      })),
      pendingStaff: pendingStaffDocs.map((s) => ({
        id: s._id.toString(),
        fullName: s.fullName,
        email: s.email,
        role: s.role,
        accountStatus: s.accountStatus,
        createdAt: s.createdAt ? new Date(s.createdAt).toISOString() : new Date().toISOString(),
      })),
      pendingLoans: pendingLoanDocs.map((l) => ({
        id: l._id?.toString() || l.loanId,
        loanId: l.loanId,
        customerName: l.customerName || "Customer Applicant",
        loanType: l.loanType,
        amount: l.amount,
        status: l.status,
        createdAt: l.createdAt ? new Date(l.createdAt).toISOString() : new Date().toISOString(),
      })),
    };

    res.status(200).json({
      success: true,
      data: {
        stats,
        recentActivity,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 2. Customer Listing with Search, Status Filter, Pagination
 */
export const getAdminCustomers = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { search, status, page = "1", limit = "10" } = req.query;
    const db = getDb();
    const usersCol = db.collection<IUser>("users");
    const accountsCol = db.collection<IBankAccount>("accounts");

    const query: any = { role: UserRole.CUSTOMER };

    if (status && status !== "ALL") {
      query.accountStatus = status;
    }

    if (search && typeof search === "string" && search.trim() !== "") {
      const reg = new RegExp(search.trim(), "i");
      query.$or = [{ fullName: reg }, { email: reg }, { phoneNumber: reg }];
    }

    const p = Math.max(1, parseInt(page as string, 10) || 1);
    const l = Math.max(1, parseInt(limit as string, 10) || 10);
    const skip = (p - 1) * l;

    const [total, customers] = await Promise.all([
      usersCol.countDocuments(query),
      usersCol.find(query).project({ password: 0 }).sort({ createdAt: -1 }).skip(skip).limit(l).toArray(),
    ]);

    // Enhance each customer with account count and balance
    const userIds = customers.map((c) => c._id.toString());
    const accounts = await accountsCol.find({ userId: { $in: userIds } }).toArray();

    const formattedCustomers = customers.map((c) => {
      const cAccounts = accounts.filter((a) => a.userId === c._id.toString());
      const totalBal = cAccounts.reduce((acc, curr) => acc + (curr.availableBalance || 0), 0);
      return {
        id: c._id.toString(),
        fullName: c.fullName,
        email: c.email,
        phoneNumber: c.phoneNumber || "N/A",
        address: c.address || "N/A",
        accountStatus: c.accountStatus,
        accountCount: cAccounts.length,
        totalBalance: totalBal,
        createdAt: c.createdAt ? new Date(c.createdAt).toISOString() : new Date().toISOString(),
      };
    });

    res.status(200).json({
      success: true,
      data: {
        customers: formattedCustomers,
        total,
        page: p,
        limit: l,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 3. Customer Details Dossier
 */
export const getAdminCustomerDetails = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = (Array.isArray(req.params.id) ? req.params.id[0] : req.params.id) as string;
    if (!ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: "Invalid customer ID format." });
      return;
    }

    const db = getDb();
    const customer = await db.collection<IUser>("users").findOne(
      { _id: new ObjectId(id), role: UserRole.CUSTOMER },
      { projection: { password: 0 } }
    );

    if (!customer) {
      res.status(404).json({ success: false, message: "Customer not found." });
      return;
    }

    const accounts = await db.collection<IBankAccount>("accounts").find({ userId: id }).toArray();
    const transactions = await db.collection<ITransaction>("transactions")
      .find({ userId: id })
      .sort({ createdAt: -1 })
      .limit(10)
      .toArray();

    res.status(200).json({
      success: true,
      data: {
        customer: {
          id: customer._id.toString(),
          fullName: customer.fullName,
          email: customer.email,
          phoneNumber: customer.phoneNumber,
          address: customer.address,
          accountStatus: customer.accountStatus,
          createdAt: customer.createdAt,
        },
        accounts: accounts.map((a) => ({
          id: a._id?.toString() || a.accountNumber,
          accountNumber: a.accountNumber,
          accountType: a.accountType,
          availableBalance: a.availableBalance,
          accountStatus: a.accountStatus,
          dailyTransferLimit: a.dailyTransferLimit,
          openedAt: a.createdAt,
        })),
        transactions: transactions.map((t) => ({
          id: t._id?.toString() || t.transactionId,
          transactionId: t.transactionId,
          accountNumber: t.accountNumber,
          type: t.type,
          amount: t.amount,
          status: t.status,
          date: t.createdAt,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 4. Update Customer Account Status (Activate, Deactivate, Block)
 */
export const updateCustomerStatus = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = (Array.isArray(req.params.id) ? req.params.id[0] : req.params.id) as string;
    const { status, reason } = req.body;

    if (!ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: "Invalid customer ID format." });
      return;
    }

    const validStatuses = [AccountStatus.ACTIVE, AccountStatus.INACTIVE, AccountStatus.BLOCKED];
    if (!validStatuses.includes(status)) {
      res.status(400).json({
        success: false,
        message: `Invalid status. Must be one of: ${validStatuses.join(", ")}`,
      });
      return;
    }

    if (req.user?.id === id) {
      res.status(403).json({
        success: false,
        message: "Self-management violation: Administrators cannot modify their own staff credentials.",
      });
      return;
    }

    const db = getDb();
    const result = await db.collection<IUser>("users").updateOne(
      { _id: new ObjectId(id), role: UserRole.CUSTOMER },
      {
        $set: {
          accountStatus: status,
          updatedAt: new Date(),
          statusChangeReason: reason || undefined,
        },
      }
    );

    if (result.matchedCount === 0) {
      res.status(404).json({ success: false, message: "Customer not found." });
      return;
    }

    res.status(200).json({
      success: true,
      message: `Customer account status successfully updated to ${status}.`,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 5. Bank Accounts Directory
 */
export const getAdminAccounts = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { search, type, status, page = "1", limit = "10" } = req.query;
    const db = getDb();
    const accountsCol = db.collection<IBankAccount>("accounts");
    const usersCol = db.collection<IUser>("users");

    const query: any = {};
    if (type && type !== "ALL") query.accountType = type;
    if (status && status !== "ALL") query.accountStatus = status;

    if (search && typeof search === "string" && search.trim() !== "") {
      const reg = new RegExp(search.trim(), "i");
      query.$or = [{ accountNumber: reg }, { userId: reg }];
    }

    const p = Math.max(1, parseInt(page as string, 10) || 1);
    const l = Math.max(1, parseInt(limit as string, 10) || 10);
    const skip = (p - 1) * l;

    const [total, accounts] = await Promise.all([
      accountsCol.countDocuments(query),
      accountsCol.find(query).sort({ createdAt: -1 }).skip(skip).limit(l).toArray(),
    ]);

    const userIds = accounts.map((a) => {
      try {
        return new ObjectId(a.userId);
      } catch {
        return null;
      }
    }).filter(Boolean) as ObjectId[];

    const users = await usersCol.find({ _id: { $in: userIds } }).project({ password: 0 }).toArray();
    const userMap = new Map(users.map((u) => [u._id.toString(), u.fullName]));

    const formattedAccounts = accounts.map((a) => ({
      id: a._id?.toString() || a.accountNumber,
      accountNumber: a.accountNumber,
      customerName: userMap.get(a.userId) || "Customer Holder",
      userId: a.userId,
      accountType: a.accountType,
      availableBalance: a.availableBalance,
      accountStatus: a.accountStatus,
      dailyTransferLimit: a.dailyTransferLimit || 5000,
      openedAt: a.createdAt ? new Date(a.createdAt).toISOString() : new Date().toISOString(),
    }));

    res.status(200).json({
      success: true,
      data: {
        accounts: formattedAccounts,
        total,
        page: p,
        limit: l,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 6. Create Bank Account for Verified Customer
 */
export const createAdminAccount = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { userId, accountType = "SAVINGS", initialDeposit = 0, dailyTransferLimit = 5000 } = req.body;

    if (!userId || !ObjectId.isValid(userId)) {
      res.status(400).json({ success: false, message: "Valid customer userId is required." });
      return;
    }

    const db = getDb();
    const customer = await db.collection<IUser>("users").findOne({
      _id: new ObjectId(userId),
      role: UserRole.CUSTOMER,
    });

    if (!customer) {
      res.status(404).json({ success: false, message: "Target verified customer not found." });
      return;
    }

    const depNum = parseFloat(initialDeposit.toString()) || 0;
    if (depNum < 0) {
      res.status(400).json({ success: false, message: "Initial deposit cannot be negative." });
      return;
    }

    const uniqueSuffix = Math.floor(1000000 + Math.random() * 9000000);
    const accountNumber = `102${uniqueSuffix}`;

    const newAccount: IBankAccount = {
      userId,
      accountNumber,
      accountType: (accountType as AccountType) || AccountType.SAVINGS,
      availableBalance: depNum,
      currency: "USD",
      accountStatus: BankAccountStatus.ACTIVE,
      dailyTransferLimit: parseFloat(dailyTransferLimit.toString()) || 5000,
      openedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const accInsertResult = await db.collection<IBankAccount>("accounts").insertOne(newAccount);

    if (depNum > 0) {
      const depositTx: ITransaction = {
        transactionId: `TX-DEP-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
        userId,
        accountId: accInsertResult.insertedId.toString(),
        accountNumber,
        type: TransactionType.DEPOSIT,
        amount: depNum,
        fee: 0,
        institutionalFee: 0,
        status: TransactionStatus.COMPLETED,
        description: "Initial opening deposit (Executive Admin Provision)",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await db.collection<ITransaction>("transactions").insertOne(depositTx);
    }

    res.status(201).json({
      success: true,
      message: `Bank account ${accountNumber} successfully provisioned for ${customer.fullName}.`,
      accountNumber,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 7. Update Bank Account Status (Freeze / Unfreeze / Block)
 */
export const updateAccountStatus = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = (Array.isArray(req.params.id) ? req.params.id[0] : req.params.id) as string;
    const { status, reason } = req.body;

    const validStatuses = ["ACTIVE", "FROZEN", "BLOCKED", "INACTIVE"];
    if (!validStatuses.includes(status)) {
      res.status(400).json({
        success: false,
        message: `Invalid account status. Must be one of: ${validStatuses.join(", ")}`,
      });
      return;
    }

    const db = getDb();
    const query = ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { accountNumber: id };
    const targetAccount = await db.collection<IBankAccount>("accounts").findOne(query);

    if (!targetAccount) {
      res.status(404).json({ success: false, message: "Bank account not found." });
      return;
    }

    await db.collection<IBankAccount>("accounts").updateOne(query, {
      $set: {
        accountStatus: status as BankAccountStatus,
        updatedAt: new Date(),
        statusChangeReason: reason || undefined,
      },
    });

    createNotification({
      userId: targetAccount.userId,
      title: `Account Status Changed: ${status}`,
      message: `Your account (${targetAccount.accountNumber}) status was updated to ${status}.${reason ? ` Reason: ${reason}` : ""}`,
      type: NotificationType.ACCOUNT,
      relatedAccountId: targetAccount.accountNumber,
      link: "/dashboard/customer/accounts",
    }).catch(console.error);

    res.status(200).json({
      success: true,
      message: `Bank account status successfully updated to ${status}.`,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 8. Update Account Daily Transfer Limit
 */
export const updateAccountLimit = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = (Array.isArray(req.params.id) ? req.params.id[0] : req.params.id) as string;
    const { dailyTransferLimit } = req.body;

    const limitNum = parseFloat(dailyTransferLimit);
    if (isNaN(limitNum) || limitNum <= 0) {
      res.status(400).json({ success: false, message: "Limit must be a positive number." });
      return;
    }

    const db = getDb();
    const query = ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { accountNumber: id };

    const result = await db.collection<IBankAccount>("accounts").updateOne(query, {
      $set: {
        dailyTransferLimit: limitNum,
        updatedAt: new Date(),
      },
    });

    if (result.matchedCount === 0) {
      res.status(404).json({ success: false, message: "Bank account not found." });
      return;
    }

    res.status(200).json({
      success: true,
      message: `Daily transfer limit successfully updated to $${limitNum.toLocaleString()}.`,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 9. Staff Management Listing
 */
export const getAdminStaff = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { status, search } = req.query;
    const db = getDb();
    const usersCol = db.collection<IUser>("users");

    const query: any = { role: UserRole.STAFF };
    if (status && status !== "ALL") query.accountStatus = status;

    if (search && typeof search === "string" && search.trim() !== "") {
      const reg = new RegExp(search.trim(), "i");
      query.$or = [{ fullName: reg }, { email: reg }];
    }

    const staffUsers = await usersCol
      .find(query)
      .project({ password: 0 })
      .sort({ createdAt: -1 })
      .toArray();

    const formattedStaff = staffUsers.map((u) => ({
      id: u._id.toString(),
      fullName: u.fullName,
      email: u.email,
      role: u.role,
      accountStatus: u.accountStatus,
      phoneNumber: u.phoneNumber || "N/A",
      createdAt: u.createdAt ? new Date(u.createdAt).toISOString() : new Date().toISOString(),
    }));

    res.status(200).json({
      success: true,
      staff: formattedStaff,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 10. Legacy / Backward Compatible Staff List
 */
export const getStaffList = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  return getAdminStaff(req, res, next);
};

/**
 * 11. Admin Action to APPROVE or REJECT a staff account
 */
export const updateStaffApproval = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { userId, action } = req.body;

    if (!userId || !action) {
      res.status(400).json({
        success: false,
        message: "userId and action (APPROVE | REJECT) are required.",
      });
      return;
    }

    if (action !== "APPROVE" && action !== "REJECT") {
      res.status(400).json({
        success: false,
        message: "Invalid action. Must be APPROVE or REJECT.",
      });
      return;
    }

    if (!ObjectId.isValid(userId)) {
      res.status(400).json({
        success: false,
        message: "Invalid user ID format.",
      });
      return;
    }

    if (req.user?.id === userId) {
      res.status(400).json({
        success: false,
        message: "Cannot modify your own administrative account.",
      });
      return;
    }

    const newStatus = action === "APPROVE" ? AccountStatus.ACTIVE : AccountStatus.REJECTED;

    const db = getDb();
    const result = await db.collection<IUser>("users").updateOne(
      { _id: new ObjectId(userId), role: UserRole.STAFF },
      {
        $set: {
          accountStatus: newStatus,
          updatedAt: new Date(),
        },
      }
    );

    if (result.matchedCount === 0) {
      res.status(404).json({
        success: false,
        message: "Staff user not found.",
      });
      return;
    }

    createNotification({
      userId: userId,
      title: action === "APPROVE" ? "Staff Access Approved" : "Staff Access Rejected",
      message: action === "APPROVE"
        ? "Your staff onboarding application has been approved by the Executive Admin. You now have full operational staff access."
        : "Your staff onboarding application has been reviewed and rejected by the Executive Admin.",
      type: NotificationType.STAFF_ONBOARDING,
      link: "/dashboard/staff",
    }).catch(console.error);

    res.status(200).json({
      success: true,
      message: `Staff member account has been ${action === "APPROVE" ? "approved" : "rejected"}.`,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 12. Update Staff Status (Activate, Deactivate, Block)
 */
export const updateStaffStatus = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = (Array.isArray(req.params.id) ? req.params.id[0] : req.params.id) as string;
    const { status, reason } = req.body;

    if (!ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: "Invalid staff user ID format." });
      return;
    }

    const validStatuses = [
      AccountStatus.ACTIVE,
      AccountStatus.REJECTED,
      AccountStatus.INACTIVE,
      AccountStatus.BLOCKED,
      AccountStatus.PENDING,
    ];

    if (!validStatuses.includes(status)) {
      res.status(400).json({
        success: false,
        message: `Invalid status. Must be one of: ${validStatuses.join(", ")}`,
      });
      return;
    }

    if (req.user?.id === id) {
      res.status(403).json({
        success: false,
        message: "Self-management violation: Administrators cannot modify their own staff credentials.",
      });
      return;
    }

    const db = getDb();
    const result = await db.collection<IUser>("users").updateOne(
      { _id: new ObjectId(id), role: UserRole.STAFF },
      {
        $set: {
          accountStatus: status,
          updatedAt: new Date(),
          statusChangeReason: reason || undefined,
        },
      }
    );

    if (result.matchedCount === 0) {
      res.status(404).json({ success: false, message: "Staff user not found." });
      return;
    }

    res.status(200).json({
      success: true,
      message: `Staff member account status successfully updated to ${status}.`,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 13. Bank-Wide Transactions Ledger
 */
export const getAdminTransactions = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { search, accountNumber, type, status, startDate, endDate, page = "1", limit = "10" } = req.query;
    const db = getDb();
    const txCol = db.collection<ITransaction>("transactions");

    const query: any = {};
    if (type && type !== "ALL") query.type = type;
    if (status && status !== "ALL") query.status = status;
    if (accountNumber && typeof accountNumber === "string" && accountNumber.trim() !== "") {
      query.accountNumber = accountNumber.trim();
    }

    if (search && typeof search === "string" && search.trim() !== "") {
      const reg = new RegExp(search.trim(), "i");
      query.$or = [{ transactionId: reg }, { accountNumber: reg }, { description: reg }];
    }

    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) query.createdAt.$gte = new Date(startDate as string);
      if (endDate) {
        const end = new Date(endDate as string);
        end.setHours(23, 59, 59, 999);
        query.createdAt.$lte = end;
      }
    }

    const p = Math.max(1, parseInt(page as string, 10) || 1);
    const l = Math.max(1, parseInt(limit as string, 10) || 10);
    const skip = (p - 1) * l;

    const [total, txList] = await Promise.all([
      txCol.countDocuments(query),
      txCol.find(query).sort({ createdAt: -1 }).skip(skip).limit(l).toArray(),
    ]);

    const formattedTx = txList.map((t) => ({
      id: t._id?.toString() || t.transactionId,
      transactionId: t.transactionId,
      userId: t.userId,
      accountNumber: t.accountNumber,
      type: t.type,
      amount: t.amount,
      fee: t.fee ?? t.institutionalFee ?? 0,
      institutionalFee: t.institutionalFee ?? t.fee ?? 0,
      status: t.status,
      description: t.description,
      reference: t.reference,
      date: t.createdAt ? new Date(t.createdAt).toISOString() : new Date().toISOString(),
      isFlagged: t.isFlagged,
      flagReason: t.flagReason,
      flaggedAt: t.flaggedAt,
    }));

    res.status(200).json({
      success: true,
      data: {
        transactions: formattedTx,
        total,
        page: p,
        limit: l,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 14. Flagged Suspicious Transactions Review
 */
export const getFlaggedTransactions = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const db = getDb();
    const flagsCol = db.collection("suspicious_flags");
    const txCol = db.collection<ITransaction>("transactions");

    // Auto-sync any transactions flagged in transactions table into suspicious_flags queue
    const orphanedFlaggedTx = await txCol.find({ isFlagged: true }).toArray();
    for (const tx of orphanedFlaggedTx) {
      await flagsCol.updateOne(
        { transactionId: tx.transactionId },
        {
          $setOnInsert: {
            transactionId: tx.transactionId,
            staffEmail: tx.flaggedBy || "Staff Officer",
            reason: tx.flagReason || "Flagged suspicious activity",
            status: "PENDING_REVIEW",
            flaggedAt: tx.flaggedAt ? new Date(tx.flaggedAt) : new Date(),
          },
        },
        { upsert: true }
      );
    }

    const flaggedList = await flagsCol.find().sort({ flaggedAt: -1 }).toArray();

    const formatted = flaggedList.map((f) => ({
      id: f._id.toString(),
      transactionId: f.transactionId,
      staffEmail: f.staffEmail || "Staff Officer",
      reason: f.reason,
      status: f.status || "PENDING_REVIEW",
      flaggedAt: f.flaggedAt ? new Date(f.flaggedAt).toISOString() : new Date().toISOString(),
      adminNotes: f.adminNotes,
      resolvedAt: f.resolvedAt,
    }));

    res.status(200).json({
      success: true,
      data: formatted,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 15. Resolve Flagged Transaction
 */
export const resolveFlaggedTransaction = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = (Array.isArray(req.params.id) ? req.params.id[0] : req.params.id) as string;
    const { outcome, adminNotes } = req.body;

    if (!outcome) {
      res.status(400).json({ success: false, message: "Review outcome is required." });
      return;
    }

    const db = getDb();
    const flagsCol = db.collection("suspicious_flags");
    const txCol = db.collection<ITransaction>("transactions");
    const query = ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { transactionId: id };

    const flagRecord = await flagsCol.findOne(query);
    const targetTxId = flagRecord?.transactionId || (typeof id === "string" ? id : undefined);

    const result = await flagsCol.updateOne(query, {
      $set: {
        status: outcome,
        adminNotes: adminNotes || undefined,
        resolvedBy: req.user?.email || "System Administrator",
        resolvedAt: new Date(),
      },
    });

    if (result.matchedCount === 0) {
      res.status(404).json({ success: false, message: "Flagged record not found." });
      return;
    }

    // Sync resolution outcome back to transactions ledger record
    if (targetTxId) {
      await txCol.updateOne(
        { transactionId: targetTxId },
        {
          $set: {
            flagStatus: outcome,
            adminComplianceNote: adminNotes || undefined,
            isFlagged: outcome === "DISMISSED" ? false : true,
            flagResolvedBy: req.user?.email || "System Administrator",
            flagResolvedAt: new Date().toISOString(),
          } as any,
        }
      );
    }

    res.status(200).json({
      success: true,
      message: `Flagged transaction marked as ${outcome}.`,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 16. Admin Loan Management Queue
 */
export const getAdminLoans = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { search, status, type, page = "1", limit = "10" } = req.query;
    const db = getDb();
    const loansCol = db.collection<ILoan>("loans");

    const query: any = {};
    if (status && status !== "ALL") query.status = status;
    if (type && type !== "ALL") query.loanType = type;

    if (search && typeof search === "string" && search.trim() !== "") {
      const reg = new RegExp(search.trim(), "i");
      query.$or = [{ loanId: reg }, { customerName: reg }, { description: reg }];
    }

    const p = Math.max(1, parseInt(page as string, 10) || 1);
    const l = Math.max(1, parseInt(limit as string, 10) || 10);
    const skip = (p - 1) * l;

    const [total, loans] = await Promise.all([
      loansCol.countDocuments(query),
      loansCol.find(query).sort({ createdAt: -1 }).skip(skip).limit(l).toArray(),
    ]);

    const formattedLoans = loans.map((loan) => ({
      id: loan._id?.toString() || loan.loanId,
      loanId: loan.loanId,
      customerName: loan.customerName || "Customer Applicant",
      userId: loan.userId,
      loanType: loan.loanType,
      amount: loan.amount,
      durationMonths: loan.durationMonths,
      monthlyIncome: loan.monthlyIncome || 0,
      employmentStatus: loan.employmentStatus || "N/A",
      description: loan.description || "",
      status: loan.status,
      interestRate: loan.interestRate || 8.5,
      remainingBalance: loan.remainingBalance !== undefined ? loan.remainingBalance : loan.amount,
      monthlyInstallment: loan.monthlyInstallment,
      repaymentSchedule: loan.repaymentSchedule || [],
      internalNotes: loan.internalNotes || [],
      forwardedToAdmin: loan.forwardedToAdmin || false,
      adminDecisionNote: loan.adminDecisionNote,
      disbursedAt: loan.disbursedAt,
      createdAt: loan.createdAt ? new Date(loan.createdAt).toISOString() : new Date().toISOString(),
    }));

    res.status(200).json({
      success: true,
      data: {
        loans: formattedLoans,
        total,
        page: p,
        limit: l,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 17. Loan Decision: Approve or Reject
 */
export const reviewLoanDecision = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = (Array.isArray(req.params.id) ? req.params.id[0] : req.params.id) as string;
    const { action, decisionNote } = req.body;

    if (action !== "APPROVE" && action !== "REJECT") {
      res.status(400).json({ success: false, message: "action must be APPROVE or REJECT." });
      return;
    }

    const db = getDb();
    const loansCol = db.collection<ILoan>("loans");
    const query = ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { loanId: id };

    const targetLoan = await loansCol.findOne(query);
    if (!targetLoan) {
      res.status(404).json({ success: false, message: "Loan application not found." });
      return;
    }

    const newStatus = action === "APPROVE" ? LoanStatus.APPROVED : LoanStatus.REJECTED;

    await loansCol.updateOne(query, {
      $set: {
        status: newStatus,
        adminDecisionNote: decisionNote || undefined,
        decidedBy: req.user?.email || "System Administrator",
        decidedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    });

    createNotification({
      userId: targetLoan.userId,
      title: action === "APPROVE" ? "Loan Application Approved!" : "Loan Application Rejected",
      message: action === "APPROVE"
        ? `Congratulations! Your ${targetLoan.loanType} application ${targetLoan.loanId} for $${targetLoan.amount.toFixed(2)} has been approved.`
        : `Your ${targetLoan.loanType} application ${targetLoan.loanId} for $${targetLoan.amount.toFixed(2)} was rejected: ${decisionNote || "Institutional underwriting criteria not met."}`,
      type: NotificationType.LOAN,
      relatedLoanId: targetLoan.loanId,
      link: "/dashboard/customer/loans",
    }).catch(console.error);

    res.status(200).json({
      success: true,
      message: `Loan application ${targetLoan.loanId} has been successfully ${newStatus.toLowerCase()}.`,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 18. Disburse Approved Loan
 */
export const disburseLoan = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = (Array.isArray(req.params.id) ? req.params.id[0] : req.params.id) as string;
    const { targetAccountNumber } = req.body;

    const db = getDb();
    const loansCol = db.collection<ILoan>("loans");
    const accountsCol = db.collection<IBankAccount>("accounts");
    const txCol = db.collection<ITransaction>("transactions");

    const query = ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { loanId: id };
    const loan = await loansCol.findOne(query);

    if (!loan) {
      res.status(404).json({ success: false, message: "Loan record not found." });
      return;
    }

    if (loan.status !== LoanStatus.APPROVED) {
      res.status(400).json({
        success: false,
        message: `Only loans in APPROVED status can be disbursed. Current status: ${loan.status}`,
      });
      return;
    }

    // Find destination account
    let account = null;
    if (targetAccountNumber) {
      account = await accountsCol.findOne({ accountNumber: targetAccountNumber, userId: loan.userId });
    }
    if (!account) {
      account = await accountsCol.findOne({ userId: loan.userId, accountStatus: BankAccountStatus.ACTIVE });
    }

    if (!account) {
      res.status(400).json({
        success: false,
        message: "No active deposit bank account found for this customer to receive funds.",
      });
      return;
    }

    // Atomically credit the customer's account
    await accountsCol.updateOne(
      { _id: account._id },
      {
        $inc: { availableBalance: loan.amount },
        $set: { updatedAt: new Date() },
      }
    );

    // Record institutional disbursement transaction
    const tx: ITransaction = {
      transactionId: `TX-DISB-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      userId: loan.userId,
      accountId: account._id?.toString() || account.accountNumber,
      accountNumber: account.accountNumber,
      type: TransactionType.LOAN_DISBURSEMENT,
      amount: loan.amount,
      fee: 0,
      institutionalFee: 0,
      status: TransactionStatus.COMPLETED,
      description: `Disbursement for Loan ${loan.loanId} (${loan.loanType})`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await txCol.insertOne(tx);

    // Update loan status to ACTIVE
    await loansCol.updateOne(query, {
      $set: {
        status: LoanStatus.ACTIVE,
        disbursedToAccount: account.accountNumber,
        disbursedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    });

    createNotification({
      userId: loan.userId,
      title: "Loan Funds Disbursed",
      message: `Your approved loan ${loan.loanId} ($${loan.amount.toFixed(2)}) has been disbursed into your account ${account.accountNumber}.`,
      type: NotificationType.LOAN,
      relatedLoanId: loan.loanId,
      relatedAccountId: account.accountNumber,
      relatedTransactionId: tx.transactionId,
      link: "/dashboard/customer/accounts",
    }).catch(console.error);

    res.status(200).json({
      success: true,
      message: `Loan ${loan.loanId} ($${loan.amount.toLocaleString()}) successfully disbursed to account ${account.accountNumber}.`,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 19. Banking Analytics Aggregation
 */
export const getAdminAnalytics = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const db = getDb();
    const txCol = db.collection<ITransaction>("transactions");
    const accountsCol = db.collection<IBankAccount>("accounts");
    const loansCol = db.collection<ILoan>("loans");
    const usersCol = db.collection<IUser>("users");

    // 1. Lifetime Deposit vs Withdrawal
    const [depAgg, withAgg] = await Promise.all([
      txCol.aggregate([
        { $match: { type: TransactionType.DEPOSIT, status: TransactionStatus.COMPLETED } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ]).toArray(),
      txCol.aggregate([
        { $match: { type: TransactionType.WITHDRAWAL, status: TransactionStatus.COMPLETED } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ]).toArray(),
    ]);

    const totalDeposited = depAgg[0]?.total || 0;
    const totalWithdrawn = withAgg[0]?.total || 0;

    // 2. Account Distribution by type
    const accDist = await accountsCol.aggregate([
      {
        $group: {
          _id: "$accountType",
          count: { $sum: 1 },
          totalBalance: { $sum: "$availableBalance" },
        },
      },
    ]).toArray();

    // 3. Loan Approval Statistics
    const loanStats = await loansCol.aggregate([
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
          totalAmount: { $sum: "$amount" },
        },
      },
    ]).toArray();

    // 4. Monthly Transaction Volume (last 6 months from database)
    const monthlyTxAgg = await txCol.aggregate([
      {
        $addFields: {
          parsedDate: {
            $convert: {
              input: "$createdAt",
              to: "date",
              onError: new Date(),
              onNull: new Date(),
            },
          },
        },
      },
      {
        $group: {
          _id: {
            year: { $year: "$parsedDate" },
            month: { $month: "$parsedDate" },
            type: "$type",
          },
          total: { $sum: "$amount" },
        },
      },
      { $sort: { "_id.year": 1, "_id.month": 1 } },
    ]).toArray();

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthlyVolumeMap: { [key: string]: { deposit: number; withdrawal: number; transfer: number } } = {};

    for (const item of monthlyTxAgg) {
      if (item._id && item._id.year && item._id.month) {
        const key = `${monthNames[item._id.month - 1]} ${item._id.year}`;
        if (!monthlyVolumeMap[key]) {
          monthlyVolumeMap[key] = { deposit: 0, withdrawal: 0, transfer: 0 };
        }
        if (item._id.type === TransactionType.DEPOSIT) monthlyVolumeMap[key].deposit += item.total;
        else if (item._id.type === TransactionType.WITHDRAWAL) monthlyVolumeMap[key].withdrawal += item.total;
        else monthlyVolumeMap[key].transfer += item.total;
      }
    }

    const monthlyTransactionVolume = Object.keys(monthlyVolumeMap).map((k) => ({
      month: k,
      depositAmount: monthlyVolumeMap[k].deposit,
      withdrawalAmount: monthlyVolumeMap[k].withdrawal,
      transferAmount: monthlyVolumeMap[k].transfer,
      totalVolume: monthlyVolumeMap[k].deposit + monthlyVolumeMap[k].withdrawal + monthlyVolumeMap[k].transfer,
    }));

    // 5. Monthly Banking Activity (Customer signups, Tx count, Loans count)
    const [userSignupsAgg, txCountAgg, loanCountAgg] = await Promise.all([
      usersCol.aggregate([
        { $match: { role: UserRole.CUSTOMER } },
        {
          $addFields: {
            parsedDate: {
              $convert: {
                input: "$createdAt",
                to: "date",
                onError: new Date(),
                onNull: new Date(),
              },
            },
          },
        },
        {
          $group: {
            _id: { year: { $year: "$parsedDate" }, month: { $month: "$parsedDate" } },
            count: { $sum: 1 },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
      ]).toArray(),
      txCol.aggregate([
        {
          $addFields: {
            parsedDate: {
              $convert: {
                input: "$createdAt",
                to: "date",
                onError: new Date(),
                onNull: new Date(),
              },
            },
          },
        },
        {
          $group: {
            _id: { year: { $year: "$parsedDate" }, month: { $month: "$parsedDate" } },
            count: { $sum: 1 },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
      ]).toArray(),
      loansCol.aggregate([
        {
          $addFields: {
            parsedDate: {
              $convert: {
                input: "$createdAt",
                to: "date",
                onError: new Date(),
                onNull: new Date(),
              },
            },
          },
        },
        {
          $group: {
            _id: { year: { $year: "$parsedDate" }, month: { $month: "$parsedDate" } },
            count: { $sum: 1 },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
      ]).toArray(),
    ]);

    const activityKeys = new Set<string>();
    const signupMap: { [k: string]: number } = {};
    const txMap: { [k: string]: number } = {};
    const loanMap: { [k: string]: number } = {};

    userSignupsAgg.forEach((u) => {
      if (u._id?.month) {
        const k = `${monthNames[u._id.month - 1]} ${u._id.year}`;
        signupMap[k] = u.count;
        activityKeys.add(k);
      }
    });

    txCountAgg.forEach((t) => {
      if (t._id?.month) {
        const k = `${monthNames[t._id.month - 1]} ${t._id.year}`;
        txMap[k] = t.count;
        activityKeys.add(k);
      }
    });

    loanCountAgg.forEach((l) => {
      if (l._id?.month) {
        const k = `${monthNames[l._id.month - 1]} ${l._id.year}`;
        loanMap[k] = l.count;
        activityKeys.add(k);
      }
    });

    const monthlyBankingActivity = Array.from(activityKeys).map((k) => ({
      month: k,
      newCustomers: signupMap[k] || 0,
      transactionsCount: txMap[k] || 0,
      loansRequested: loanMap[k] || 0,
    }));

    const analyticsData: AdminAnalyticsData = {
      monthlyTransactionVolume,
      depositVsWithdrawal: {
        totalDeposited,
        totalWithdrawn,
        netCashflow: totalDeposited - totalWithdrawn,
      },
      accountDistribution: accDist.map((d) => ({
        type: d._id || "STANDARD",
        count: d.count,
        totalBalance: d.totalBalance,
      })),
      loanApprovalStats: loanStats.map((l) => ({
        status: l._id || "PENDING",
        count: l.count,
        totalAmount: l.totalAmount,
      })),
      monthlyBankingActivity,
    };

    res.status(200).json({
      success: true,
      data: analyticsData,
    });
  } catch (error) {
    next(error);
  }
};
