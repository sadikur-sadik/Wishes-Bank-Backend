import { Response, NextFunction } from "express";
import { AuthenticatedRequest } from "../middlewares/auth.middleware";
import { getDb } from "../config/db";
import { ObjectId } from "mongodb";
import { IUser, UserRole, AccountStatus } from "../types/user";
import { IBankAccount, AccountType, BankAccountStatus } from "../types/account";
import {
  ITransaction,
  TransactionType,
  TransactionStatus,
  IDepositRequest,
  IWithdrawalRequest,
  RequestStatus,
  ILoan,
  LoanStatus,
} from "../types/customer";
import { InternalLoanNote } from "../types/staff";
import { createNotification, notifyRole } from "../services/notification.service";
import { NotificationType } from "../types/notification";

/**
 * GET /staff/overview
 * Real operational statistics and pending approval queues
 */
export const getStaffOverview = async (
  _req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const db = getDb();

    // 1. Total active/registered customers
    const totalCustomers = await db
      .collection<IUser>("users")
      .countDocuments({ role: UserRole.CUSTOMER });

    // 2. Total depository bank accounts
    const totalAccounts = await db
      .collection<IBankAccount>("accounts")
      .countDocuments();

    // 3. Pending deposit and withdrawal requests
    const pendingDepositsCount = await db
      .collection<IDepositRequest>("deposit_requests")
      .countDocuments({ status: RequestStatus.PENDING });

    const pendingWithdrawalsCount = await db
      .collection<IWithdrawalRequest>("withdrawal_requests")
      .countDocuments({ status: RequestStatus.PENDING });

    const pendingTransactions = pendingDepositsCount + pendingWithdrawalsCount;

    // 4. Pending loan applications awaiting review
    const pendingLoans = await db
      .collection<ILoan>("loans")
      .countDocuments({ status: { $in: [LoanStatus.PENDING, LoanStatus.UNDER_REVIEW] } });

    // 5. Recent Queues
    const recentCustomers = await db
      .collection<IUser>("users")
      .find({ role: UserRole.CUSTOMER })
      .sort({ createdAt: -1 })
      .limit(5)
      .project({ password: 0 })
      .toArray();

    const recentAccounts = await db
      .collection<IBankAccount>("accounts")
      .find({})
      .sort({ createdAt: -1 })
      .limit(5)
      .toArray();

    const pendingDeposits = await db
      .collection<IDepositRequest>("deposit_requests")
      .find({ status: RequestStatus.PENDING })
      .sort({ createdAt: -1 })
      .limit(5)
      .toArray();

    const pendingWithdrawals = await db
      .collection<IWithdrawalRequest>("withdrawal_requests")
      .find({ status: RequestStatus.PENDING })
      .sort({ createdAt: -1 })
      .limit(5)
      .toArray();

    const pendingLoansList = await db
      .collection<ILoan>("loans")
      .find({ status: { $in: [LoanStatus.PENDING, LoanStatus.UNDER_REVIEW] } })
      .sort({ createdAt: -1 })
      .limit(5)
      .toArray();

    res.json({
      success: true,
      data: {
        stats: {
          totalCustomers,
          totalAccounts,
          pendingTransactions,
          pendingLoans,
        },
        queues: {
          recentCustomers: recentCustomers.map((c) => ({
            id: c._id?.toString(),
            fullName: c.fullName,
            email: c.email,
            phoneNumber: c.phoneNumber,
            accountStatus: c.accountStatus,
            createdAt: c.createdAt,
          })),
          recentAccounts: recentAccounts.map((a) => ({
            id: a._id?.toString(),
            accountNumber: a.accountNumber,
            accountType: a.accountType,
            availableBalance: a.availableBalance,
            accountStatus: a.accountStatus,
            createdAt: a.createdAt,
          })),
          pendingDeposits: pendingDeposits.map((d) => ({
            id: d._id?.toString(),
            requestId: d.requestId,
            accountNumber: d.accountNumber,
            amount: d.amount,
            description: d.description,
            requestDate: d.requestDate || d.createdAt,
          })),
          pendingWithdrawals: pendingWithdrawals.map((w) => ({
            id: w._id?.toString(),
            requestId: w.requestId,
            accountNumber: w.accountNumber,
            amount: w.amount,
            description: w.description,
            requestDate: w.requestDate || w.createdAt,
          })),
          pendingLoansList: pendingLoansList.map((l) => ({
            id: l._id?.toString(),
            loanId: l.loanId,
            loanType: l.loanType,
            amount: l.amount,
            status: l.status,
            createdAt: l.createdAt,
          })),
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /staff/customers
 * List customers with search, status filtering, and pagination
 */
export const getStaffCustomers = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { search, status, page = "1", limit = "10" } = req.query;

    const query: Record<string, unknown> = { role: UserRole.CUSTOMER };

    if (search && typeof search === "string" && search.trim() !== "") {
      query.$or = [
        { fullName: { $regex: search.trim(), $options: "i" } },
        { email: { $regex: search.trim(), $options: "i" } },
        { phoneNumber: { $regex: search.trim(), $options: "i" } },
      ];
    }

    if (status && typeof status === "string" && status !== "ALL") {
      query.accountStatus = status;
    }

    const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
    const limitNum = Math.max(1, Math.min(50, parseInt(limit as string, 10) || 10));
    const skip = (pageNum - 1) * limitNum;

    const db = getDb();
    const total = await db.collection<IUser>("users").countDocuments(query);
    const users = await db
      .collection<IUser>("users")
      .find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .project({ password: 0 })
      .toArray();

    // Count accounts for each customer
    const customersWithAccounts = await Promise.all(
      users.map(async (u) => {
        const uId = u._id?.toString();
        const accountCount = await db
          .collection<IBankAccount>("accounts")
          .countDocuments({ userId: uId });

        return {
          id: uId,
          fullName: u.fullName,
          email: u.email,
          phoneNumber: u.phoneNumber || "N/A",
          accountStatus: u.accountStatus,
          accountCount,
          createdAt: u.createdAt,
        };
      })
    );

    res.json({
      success: true,
      data: {
        customers: customersWithAccounts,
        pagination: {
          total,
          page: pageNum,
          limit: limitNum,
          totalPages: Math.ceil(total / limitNum) || 1,
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /staff/customers
 * Staff register a new verified customer
 */
export const createStaffCustomer = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { fullName, email, password, phoneNumber, address } = req.body;

    if (!fullName || !email || !password) {
      res.status(400).json({
        success: false,
        message: "Full Name, Email address, and initial Password are required.",
      });
      return;
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const db = getDb();
    const usersCollection = db.collection<IUser>("users");

    // Check unique email
    const existing = await usersCollection.findOne({ email: normalizedEmail });
    if (existing) {
      res.status(409).json({
        success: false,
        message: "A user with this email address already exists.",
      });
      return;
    }

    const now = new Date();
    const newCustomer: IUser = {
      fullName: fullName.trim(),
      email: normalizedEmail,
      password: String(password), // Simple plain password per dummy academic requirements
      role: UserRole.CUSTOMER, // Staff can ONLY create CUSTOMER role
      accountStatus: AccountStatus.ACTIVE,
      phoneNumber: phoneNumber ? String(phoneNumber).trim() : undefined,
      profilePicture: "",
      createdAt: now,
      updatedAt: now,
    };

    const insertResult = await usersCollection.insertOne(newCustomer);
    const customerId = insertResult.insertedId.toString();

    // Automatically provision initial savings account for seamless customer onboarding
    const initialAccountNumber = `WB-${Math.floor(1000 + Math.random() * 9000)}-${Math.floor(
      1000 + Math.random() * 9000
    )}-${Math.floor(10 + Math.random() * 90)}`;

    const initialAccount: IBankAccount = {
      userId: customerId,
      accountNumber: initialAccountNumber,
      accountType: AccountType.SAVINGS,
      availableBalance: 0,
      currency: "USD",
      accountStatus: BankAccountStatus.ACTIVE,
      openedAt: now,
      dailyTransferLimit: 10000,
      createdAt: now,
      updatedAt: now,
    };

    await db.collection<IBankAccount>("accounts").insertOne(initialAccount);

    res.status(201).json({
      success: true,
      message: "Customer successfully registered and initial savings account opened.",
      data: {
        id: customerId,
        fullName: newCustomer.fullName,
        email: newCustomer.email,
        phoneNumber: newCustomer.phoneNumber,
        accountStatus: newCustomer.accountStatus,
        initialAccountNumber,
        createdAt: now,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /staff/customers/:id
 * Customer profile details with their accounts and transactions
 */
export const getStaffCustomerDetails = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;

    if (!id || !ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: "Valid customer ID is required" });
      return;
    }

    const db = getDb();
    const customer = await db
      .collection<IUser>("users")
      .findOne({ _id: new ObjectId(id), role: UserRole.CUSTOMER }, { projection: { password: 0 } });

    if (!customer) {
      res.status(404).json({ success: false, message: "Customer profile not found" });
      return;
    }

    const accounts = await db
      .collection<IBankAccount>("accounts")
      .find({ userId: id })
      .toArray();

    const transactions = await db
      .collection<ITransaction>("transactions")
      .find({ userId: id })
      .sort({ createdAt: -1 })
      .limit(10)
      .toArray();

    res.json({
      success: true,
      data: {
        customer: {
          id: customer._id?.toString(),
          fullName: customer.fullName,
          email: customer.email,
          phoneNumber: customer.phoneNumber || "N/A",
          accountStatus: customer.accountStatus,
          createdAt: customer.createdAt,
        },
        accounts: accounts.map((a) => ({
          id: a._id?.toString(),
          accountNumber: a.accountNumber,
          accountType: a.accountType,
          availableBalance: a.availableBalance,
          accountStatus: a.accountStatus,
          dailyTransferLimit: a.dailyTransferLimit,
          openedAt: a.openedAt,
        })),
        recentTransactions: transactions.map((t) => ({
          id: t._id?.toString(),
          transactionId: t.transactionId,
          type: t.type,
          amount: t.amount,
          status: t.status,
          description: t.description,
          date: t.createdAt,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /staff/accounts
 * List all customer bank accounts with search and filters
 */
export const getStaffAccounts = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { search, type, status, page = "1", limit = "10" } = req.query;

    const query: Record<string, unknown> = {};

    if (search && typeof search === "string" && search.trim() !== "") {
      query.$or = [
        { accountNumber: { $regex: search.trim(), $options: "i" } },
        { userId: { $regex: search.trim(), $options: "i" } },
      ];
    }

    if (type && typeof type === "string" && type !== "ALL") {
      query.accountType = type;
    }

    if (status && typeof status === "string" && status !== "ALL") {
      query.accountStatus = status;
    }

    const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
    const limitNum = Math.max(1, Math.min(50, parseInt(limit as string, 10) || 10));
    const skip = (pageNum - 1) * limitNum;

    const db = getDb();
    const total = await db.collection<IBankAccount>("accounts").countDocuments(query);
    const accounts = await db
      .collection<IBankAccount>("accounts")
      .find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .toArray();

    // Attach customer names
    const accountsWithCustomer = await Promise.all(
      accounts.map(async (acc) => {
        let customerName = "Unknown Customer";
        if (ObjectId.isValid(acc.userId)) {
          const user = await db
            .collection<IUser>("users")
            .findOne({ _id: new ObjectId(acc.userId) });
          if (user) customerName = user.fullName;
        }

        return {
          id: acc._id?.toString(),
          accountNumber: acc.accountNumber,
          customerName,
          userId: acc.userId,
          accountType: acc.accountType,
          availableBalance: acc.availableBalance,
          accountStatus: acc.accountStatus,
          dailyTransferLimit: acc.dailyTransferLimit || 10000,
          openedAt: acc.openedAt || acc.createdAt,
        };
      })
    );

    res.json({
      success: true,
      data: {
        accounts: accountsWithCustomer,
        pagination: {
          total,
          page: pageNum,
          limit: limitNum,
          totalPages: Math.ceil(total / limitNum) || 1,
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /staff/accounts
 * Staff create a new bank account for an existing customer
 */
export const createStaffAccount = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { userId, accountType, initialDeposit = 0 } = req.body;

    if (!userId || !ObjectId.isValid(userId)) {
      res.status(400).json({ success: false, message: "Valid Customer ID is required" });
      return;
    }

    if (!accountType) {
      res.status(400).json({ success: false, message: "Account Type is required" });
      return;
    }

    const db = getDb();
    const customer = await db
      .collection<IUser>("users")
      .findOne({ _id: new ObjectId(userId), role: UserRole.CUSTOMER });

    if (!customer) {
      res.status(404).json({ success: false, message: "Designated customer does not exist" });
      return;
    }

    const now = new Date();
    const accountNumber = `WB-${Math.floor(1000 + Math.random() * 9000)}-${Math.floor(
      1000 + Math.random() * 9000
    )}-${Math.floor(10 + Math.random() * 90)}`;

    const depositAmount = Math.max(0, parseFloat(initialDeposit) || 0);

    const newAccount: IBankAccount = {
      userId,
      accountNumber,
      accountType: accountType as AccountType,
      availableBalance: depositAmount,
      currency: "USD",
      accountStatus: BankAccountStatus.ACTIVE,
      openedAt: now,
      dailyTransferLimit: accountType === AccountType.BUSINESS ? 100000 : 25000,
      createdAt: now,
      updatedAt: now,
    };

    const insertResult = await db.collection<IBankAccount>("accounts").insertOne(newAccount);

    if (depositAmount > 0) {
      const nowIso = now.toISOString();
      const initialTxn: ITransaction = {
        transactionId: `TXN-DEP-${Date.now().toString().slice(-6)}-${Math.floor(1000 + Math.random() * 9000)}`,
        userId,
        accountId: insertResult.insertedId.toString(),
        accountNumber,
        type: TransactionType.DEPOSIT,
        amount: depositAmount,
        fee: 0,
        status: TransactionStatus.COMPLETED,
        description: `Initial opening depository settlement`,
        reference: `REF-INIT-${Date.now().toString(36).toUpperCase()}`,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await db.collection<ITransaction>("transactions").insertOne(initialTxn);
    }

    res.status(201).json({
      success: true,
      message: `Bank account ${accountNumber} successfully established for ${customer.fullName}.`,
      data: {
        id: insertResult.insertedId.toString(),
        accountNumber,
        customerName: customer.fullName,
        accountType: newAccount.accountType,
        availableBalance: newAccount.availableBalance,
        status: newAccount.accountStatus,
        openedAt: now,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /staff/transactions
 * Global transaction review ledger with search, filtering, and pagination
 */
export const getStaffTransactions = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const {
      search,
      type,
      status,
      startDate,
      endDate,
      page = "1",
      limit = "10",
    } = req.query;

    const query: Record<string, unknown> = {};

    if (search && typeof search === "string" && search.trim() !== "") {
      query.$or = [
        { transactionId: { $regex: search.trim(), $options: "i" } },
        { description: { $regex: search.trim(), $options: "i" } },
        { accountNumber: { $regex: search.trim(), $options: "i" } },
        { reference: { $regex: search.trim(), $options: "i" } },
      ];
    }

    if (type && typeof type === "string" && type !== "ALL") {
      query.type = type;
    }

    if (status && typeof status === "string" && status !== "ALL") {
      query.status = status;
    }

    if (startDate || endDate) {
      const dateFilter: Record<string, unknown> = {};
      if (startDate && typeof startDate === "string") {
        dateFilter.$gte = new Date(startDate).toISOString();
      }
      if (endDate && typeof endDate === "string") {
        const e = new Date(endDate);
        e.setHours(23, 59, 59, 999);
        dateFilter.$lte = e.toISOString();
      }
      query.createdAt = dateFilter;
    }

    const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
    const limitNum = Math.max(1, Math.min(50, parseInt(limit as string, 10) || 10));
    const skip = (pageNum - 1) * limitNum;

    const db = getDb();
    const total = await db.collection<ITransaction>("transactions").countDocuments(query);
    const transactions = await db
      .collection<ITransaction>("transactions")
      .find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .toArray();

    res.json({
      success: true,
      data: {
        transactions: transactions.map((t) => ({
          id: t._id?.toString(),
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
          isFlagged: (t as any).isFlagged || false,
          flagReason: (t as any).flagReason,
          flaggedAt: (t as any).flaggedAt,
          date: t.createdAt,
        })),
        pagination: {
          total,
          page: pageNum,
          limit: limitNum,
          totalPages: Math.ceil(total / limitNum) || 1,
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /staff/transactions/pending
 * Pending deposit & withdrawal requests requiring officer decision
 */
export const getStaffPendingRequests = async (
  _req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const db = getDb();

    const pendingDeposits = await db
      .collection<IDepositRequest>("deposit_requests")
      .find({ status: RequestStatus.PENDING })
      .sort({ createdAt: -1 })
      .toArray();

    const pendingWithdrawals = await db
      .collection<IWithdrawalRequest>("withdrawal_requests")
      .find({ status: RequestStatus.PENDING })
      .sort({ createdAt: -1 })
      .toArray();

    res.json({
      success: true,
      data: {
        deposits: pendingDeposits.map((d) => ({
          id: d._id?.toString(),
          requestId: d.requestId,
          userId: d.userId,
          accountNumber: d.accountNumber,
          amount: d.amount,
          description: d.description,
          status: d.status,
          date: d.requestDate || d.createdAt,
        })),
        withdrawals: pendingWithdrawals.map((w) => ({
          id: w._id?.toString(),
          requestId: w.requestId,
          userId: w.userId,
          accountNumber: w.accountNumber,
          amount: w.amount,
          description: w.description,
          status: w.status,
          date: w.requestDate || w.createdAt,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /staff/transactions/requests/:type/:id
 * Staff officer approve or reject pending deposit or withdrawal request
 */
export const reviewStaffRequest = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const rawType = req.params.type;
    const type = Array.isArray(rawType) ? rawType[0] : rawType;
    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;

    const { action, decisionNote } = req.body;

    if (!action || (action !== "APPROVE" && action !== "REJECT")) {
      res.status(400).json({
        success: false,
        message: "Action must be either 'APPROVE' or 'REJECT'",
      });
      return;
    }

    if (!id || typeof id !== "string") {
      res.status(400).json({ success: false, message: "Valid Request ID required" });
      return;
    }

    const reqQuery: any = ObjectId.isValid(id)
      ? { $or: [{ _id: new ObjectId(id) }, { requestId: id }] }
      : { requestId: id };

    const db = getDb();
    const now = new Date();
    const nowIso = now.toISOString();

    if (type === "deposit") {
      const depositReq = await db
        .collection<IDepositRequest>("deposit_requests")
        .findOne(reqQuery);

      if (!depositReq) {
        res.status(404).json({ success: false, message: "Deposit request not found" });
        return;
      }

      if (depositReq.userId === req.user?.id) {
        res.status(403).json({
          success: false,
          message: "Self-approval violation: Officers cannot approve their own deposit requests.",
        });
        return;
      }

      if (depositReq.status !== RequestStatus.PENDING) {
        res.status(400).json({
          success: false,
          message: `Request is already ${depositReq.status} and cannot be modified`,
        });
        return;
      }

      if (action === "APPROVE") {
        // Credit the customer's account balance
        await db.collection<IBankAccount>("accounts").updateOne(
          { accountNumber: depositReq.accountNumber },
          {
            $inc: { availableBalance: depositReq.amount },
            $set: { updatedAt: now },
          }
        );

        // Record completed DEPOSIT transaction
        const txnId = `TXN-DEP-${Date.now().toString().slice(-6)}-${Math.floor(1000 + Math.random() * 9000)}`;
        const depositTxn: ITransaction = {
          transactionId: txnId,
          userId: depositReq.userId,
          accountId: depositReq.accountId,
          accountNumber: depositReq.accountNumber,
          type: TransactionType.DEPOSIT,
          amount: depositReq.amount,
          fee: 0,
          institutionalFee: 0,
          status: TransactionStatus.COMPLETED,
          description: `Approved deposit: ${depositReq.description}`,
          reference: depositReq.requestId,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        await db.collection<ITransaction>("transactions").insertOne(depositTxn);

        // Update request status to APPROVED
        await db.collection<IDepositRequest>("deposit_requests").updateOne(
          reqQuery,
          {
            $set: {
              status: RequestStatus.APPROVED,
              processedAt: nowIso,
              adminNote: decisionNote || `Approved by staff officer ${req.user?.email || "Staff Officer"}`,
              updatedAt: nowIso,
            },
          }
        );

        // Notify customer
        createNotification({
          userId: depositReq.userId,
          title: "Deposit Request Approved",
          message: `Your deposit request ${depositReq.requestId} for $${depositReq.amount.toFixed(2)} has been approved and credited.`,
          type: NotificationType.DEPOSIT,
          relatedTransactionId: txnId,
          relatedAccountId: depositReq.accountId,
          link: "/dashboard/customer/deposits",
        }).catch(console.error);

        res.json({
          success: true,
          message: `Deposit request ${depositReq.requestId} approved and $${depositReq.amount.toFixed(2)} credited.`,
        });
        return;
      } else {
        // REJECT deposit
        await db.collection<IDepositRequest>("deposit_requests").updateOne(
          reqQuery,
          {
            $set: {
              status: RequestStatus.REJECTED,
              processedAt: nowIso,
              adminNote: decisionNote || `Rejected by staff officer ${req.user?.email || "Staff Officer"}`,
              updatedAt: nowIso,
            },
          }
        );

        // Notify customer
        createNotification({
          userId: depositReq.userId,
          title: "Deposit Request Rejected",
          message: `Your deposit request ${depositReq.requestId} for $${depositReq.amount.toFixed(2)} was rejected: ${decisionNote || "Verification declined"}`,
          type: NotificationType.DEPOSIT,
          relatedAccountId: depositReq.accountId,
          link: "/dashboard/customer/deposits",
        }).catch(console.error);

        res.json({
          success: true,
          message: `Deposit request ${depositReq.requestId} has been rejected.`,
        });
        return;
      }
    } else if (type === "withdrawal") {
      const withdrawalReq = await db
        .collection<IWithdrawalRequest>("withdrawal_requests")
        .findOne(reqQuery);

      if (!withdrawalReq) {
        res.status(404).json({ success: false, message: "Withdrawal request not found" });
        return;
      }

      if (withdrawalReq.userId === req.user?.id) {
        res.status(403).json({
          success: false,
          message: "Self-approval violation: Officers cannot approve their own withdrawal requests.",
        });
        return;
      }

      if (withdrawalReq.status !== RequestStatus.PENDING) {
        res.status(400).json({
          success: false,
          message: `Request is already ${withdrawalReq.status} and cannot be modified`,
        });
        return;
      }

      if (action === "APPROVE") {
        // Verify balance solvency before executing debit
        const account = await db
          .collection<IBankAccount>("accounts")
          .findOne({ accountNumber: withdrawalReq.accountNumber });

        if (!account || account.availableBalance < withdrawalReq.amount) {
          res.status(400).json({
            success: false,
            message: `Cannot approve withdrawal: Insufficient available balance ($${account?.availableBalance.toFixed(2) || 0}).`,
          });
          return;
        }

        // Debit the customer's account balance
        await db.collection<IBankAccount>("accounts").updateOne(
          { accountNumber: withdrawalReq.accountNumber },
          {
            $inc: { availableBalance: -withdrawalReq.amount },
            $set: { updatedAt: now },
          }
        );

        // Record completed WITHDRAWAL transaction
        const txnId = `TXN-WTH-${Date.now().toString().slice(-6)}-${Math.floor(1000 + Math.random() * 9000)}`;
        const withdrawalTxn: ITransaction = {
          transactionId: txnId,
          userId: withdrawalReq.userId,
          accountId: withdrawalReq.accountId,
          accountNumber: withdrawalReq.accountNumber,
          type: TransactionType.WITHDRAWAL,
          amount: withdrawalReq.amount,
          fee: 0,
          institutionalFee: 0,
          status: TransactionStatus.COMPLETED,
          description: `Approved withdrawal: ${withdrawalReq.description}`,
          reference: withdrawalReq.requestId,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        await db.collection<ITransaction>("transactions").insertOne(withdrawalTxn);

        // Update request status to APPROVED
        await db.collection<IWithdrawalRequest>("withdrawal_requests").updateOne(
          reqQuery,
          {
            $set: {
              status: RequestStatus.APPROVED,
              processedAt: nowIso,
              adminNote: decisionNote || `Approved by staff officer ${req.user?.email || "Staff Officer"}`,
              updatedAt: nowIso,
            },
          }
        );

        // Notify customer
        createNotification({
          userId: withdrawalReq.userId,
          title: "Withdrawal Request Approved",
          message: `Your withdrawal request ${withdrawalReq.requestId} for $${withdrawalReq.amount.toFixed(2)} has been approved and disbursed.`,
          type: NotificationType.WITHDRAWAL,
          relatedTransactionId: txnId,
          relatedAccountId: withdrawalReq.accountId,
          link: "/dashboard/customer/withdrawals",
        }).catch(console.error);

        res.json({
          success: true,
          message: `Withdrawal request ${withdrawalReq.requestId} approved and $${withdrawalReq.amount.toFixed(2)} disbursed.`,
        });
        return;
      } else {
        // REJECT withdrawal
        await db.collection<IWithdrawalRequest>("withdrawal_requests").updateOne(
          reqQuery,
          {
            $set: {
              status: RequestStatus.REJECTED,
              processedAt: nowIso,
              adminNote: decisionNote || `Rejected by staff officer ${req.user?.email || "Staff Officer"}`,
              updatedAt: nowIso,
            },
          }
        );

        // Notify customer
        createNotification({
          userId: withdrawalReq.userId,
          title: "Withdrawal Request Rejected",
          message: `Your withdrawal request ${withdrawalReq.requestId} for $${withdrawalReq.amount.toFixed(2)} was rejected: ${decisionNote || "Requirements not met"}`,
          type: NotificationType.WITHDRAWAL,
          relatedAccountId: withdrawalReq.accountId,
          link: "/dashboard/customer/withdrawals",
        }).catch(console.error);

        res.json({
          success: true,
          message: `Withdrawal request ${withdrawalReq.requestId} has been rejected.`,
        });
        return;
      }
    } else {
      res.status(400).json({ success: false, message: "Invalid request type (deposit or withdrawal)" });
    }
  } catch (error) {
    next(error);
  }
};

/**
 * POST /staff/transactions/:id/flag
 * Flag a suspicious transaction for administrative review
 */
export const flagSuspiciousTransaction = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;
    const { reason } = req.body;

    if (!reason || String(reason).trim().length < 5) {
      res.status(400).json({
        success: false,
        message: "A clear compliance reason is required to flag a transaction (min 5 chars)",
      });
      return;
    }

    const db = getDb();
    const query: Record<string, unknown> = {};
    if (ObjectId.isValid(id)) {
      query.$or = [{ _id: new ObjectId(id) }, { transactionId: id }];
    } else {
      query.transactionId = id;
    }

    const transaction = await db.collection<ITransaction>("transactions").findOne(query);
    if (!transaction) {
      res.status(404).json({ success: false, message: "Transaction record not found" });
      return;
    }

    const nowIso = new Date().toISOString();
    await db.collection<ITransaction>("transactions").updateOne(query, {
      $set: {
        isFlagged: true,
        flaggedBy: req.user?.email || "Staff Officer",
        flagReason: String(reason).trim(),
        flaggedAt: nowIso,
        updatedAt: nowIso,
      },
    });

    // Also persist record in suspicious_flags collection for Admin investigation queue
    await db.collection("suspicious_flags").updateOne(
      { transactionId: transaction.transactionId },
      {
        $set: {
          transactionId: transaction.transactionId,
          staffEmail: req.user?.email || "Staff Officer",
          reason: String(reason).trim(),
          status: "PENDING_REVIEW",
          flaggedAt: new Date(),
        },
      },
      { upsert: true }
    );

    notifyRole(UserRole.ADMIN, {
      title: "Suspicious Transaction Flagged",
      message: `Transaction ${transaction.transactionId} ($${transaction.amount.toFixed(2)}) was flagged for review by ${req.user?.email || "Staff"}: ${String(reason).trim()}`,
      type: NotificationType.SECURITY,
      relatedTransactionId: transaction.transactionId,
      link: "/dashboard/admin/transactions",
    }).catch(console.error);

    res.json({
      success: true,
      message: `Transaction ${transaction.transactionId} has been successfully flagged for Executive Admin review.`,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /staff/loans
 * List all customer loan applications with search and filters
 */
export const getStaffLoans = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { search, status, type, page = "1", limit = "10" } = req.query;

    const query: Record<string, unknown> = {};

    if (search && typeof search === "string" && search.trim() !== "") {
      query.$or = [
        { loanId: { $regex: search.trim(), $options: "i" } },
        { description: { $regex: search.trim(), $options: "i" } },
      ];
    }

    if (status && typeof status === "string" && status !== "ALL") {
      query.status = status;
    }

    if (type && typeof type === "string" && type !== "ALL") {
      query.loanType = type;
    }

    const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
    const limitNum = Math.max(1, Math.min(50, parseInt(limit as string, 10) || 10));
    const skip = (pageNum - 1) * limitNum;

    const db = getDb();
    const total = await db.collection<ILoan>("loans").countDocuments(query);
    const loans = await db
      .collection<ILoan>("loans")
      .find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .toArray();

    // Attach customer names
    const loansWithCustomer = await Promise.all(
      loans.map(async (l) => {
        let customerName = "Unknown Customer";
        if (ObjectId.isValid(l.userId)) {
          const user = await db
            .collection<IUser>("users")
            .findOne({ _id: new ObjectId(l.userId) });
          if (user) customerName = user.fullName;
        }

        return {
          id: l._id?.toString(),
          loanId: l.loanId,
          customerName,
          loanType: l.loanType,
          amount: l.amount,
          durationMonths: l.durationMonths,
          monthlyIncome: l.monthlyIncome,
          employmentStatus: l.employmentStatus,
          description: l.description,
          status: l.status,
          interestRate: l.interestRate || 5.5,
          remainingBalance: l.remainingBalance !== undefined ? l.remainingBalance : l.amount,
          monthlyInstallment: l.monthlyInstallment,
          internalNotes: (l as any).internalNotes || [],
          forwardedToAdmin: (l as any).forwardedToAdmin || false,
          createdAt: l.createdAt,
        };
      })
    );

    res.json({
      success: true,
      data: {
        loans: loansWithCustomer,
        pagination: {
          total,
          page: pageNum,
          limit: limitNum,
          totalPages: Math.ceil(total / limitNum) || 1,
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /staff/loans/:id
 * Single loan application details with customer profile and internal notes
 */
export const getStaffLoanDetails = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;

    if (!id) {
      res.status(400).json({ success: false, message: "Valid Loan ID required" });
      return;
    }

    const db = getDb();
    const query: Record<string, unknown> = {};
    if (ObjectId.isValid(id)) {
      query.$or = [{ _id: new ObjectId(id) }, { loanId: id }];
    } else {
      query.loanId = id;
    }

    const loan = await db.collection<ILoan>("loans").findOne(query);
    if (!loan) {
      res.status(404).json({ success: false, message: "Loan application not found" });
      return;
    }

    let customer = null;
    if (ObjectId.isValid(loan.userId)) {
      customer = await db
        .collection<IUser>("users")
        .findOne({ _id: new ObjectId(loan.userId) }, { projection: { password: 0 } });
    }

    res.json({
      success: true,
      data: {
        id: loan._id?.toString(),
        loanId: loan.loanId,
        customer: customer
          ? {
              id: customer._id?.toString(),
              fullName: customer.fullName,
              email: customer.email,
              phoneNumber: customer.phoneNumber,
            }
          : null,
        loanType: loan.loanType,
        amount: loan.amount,
        durationMonths: loan.durationMonths,
        monthlyIncome: loan.monthlyIncome,
        employmentStatus: loan.employmentStatus,
        description: loan.description,
        status: loan.status,
        interestRate: loan.interestRate || 5.5,
        remainingBalance: loan.remainingBalance !== undefined ? loan.remainingBalance : loan.amount,
        monthlyInstallment: loan.monthlyInstallment,
        repaymentSchedule: loan.repaymentSchedule || [],
        internalNotes: (loan as any).internalNotes || [],
        forwardedToAdmin: (loan as any).forwardedToAdmin || false,
        createdAt: loan.createdAt,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /staff/loans/:id/notes
 * Add internal staff notes to a loan application
 */
export const addStaffLoanNote = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;
    const { content } = req.body;

    if (!content || String(content).trim().length === 0) {
      res.status(400).json({ success: false, message: "Note content cannot be empty" });
      return;
    }

    const db = getDb();
    const query: Record<string, unknown> = {};
    if (ObjectId.isValid(id)) {
      query.$or = [{ _id: new ObjectId(id) }, { loanId: id }];
    } else {
      query.loanId = id;
    }

    const loan = await db.collection<ILoan>("loans").findOne(query);
    if (!loan) {
      res.status(404).json({ success: false, message: "Loan application not found" });
      return;
    }

    const note: InternalLoanNote = {
      id: `NOTE-${Date.now().toString().slice(-6)}`,
      content: String(content).trim(),
      staffName: req.user?.email || "Staff Officer" || "Staff Officer",
      staffEmail: req.user?.email || "staff@wishesbank.com",
      createdAt: new Date().toISOString(),
    };

    await db.collection<ILoan>("loans").updateOne(query, {
      $push: { internalNotes: note } as any,
      $set: { updatedAt: new Date().toISOString() },
    });

    res.status(201).json({
      success: true,
      message: "Internal staff note recorded successfully",
      data: note,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /staff/loans/:id/forward
 * Forward loan application to Admin for review
 * Enforces rule: Staff cannot approve/reject, only forward!
 */
export const forwardStaffLoanToAdmin = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;

    const db = getDb();
    const query: Record<string, unknown> = {};
    if (ObjectId.isValid(id)) {
      query.$or = [{ _id: new ObjectId(id) }, { loanId: id }];
    } else {
      query.loanId = id;
    }

    const loan = await db.collection<ILoan>("loans").findOne(query);
    if (!loan) {
      res.status(404).json({ success: false, message: "Loan application not found" });
      return;
    }

    const nowIso = new Date().toISOString();
    await db.collection<ILoan>("loans").updateOne(query, {
      $set: {
        status: LoanStatus.UNDER_REVIEW,
        forwardedToAdmin: true,
        forwardedBy: req.user?.email || "Staff Officer",
        forwardedAt: nowIso,
        updatedAt: nowIso,
      } as any,
    });

    notifyRole(UserRole.ADMIN, {
      title: "Loan Forwarded for Admin Review",
      message: `Loan application ${loan.loanId} ($${loan.amount.toFixed(2)}) has been screened by staff and forwarded for executive decision.`,
      type: NotificationType.LOAN,
      relatedLoanId: loan.loanId,
      link: "/dashboard/admin/loans",
    }).catch(console.error);

    createNotification({
      userId: loan.userId,
      title: "Loan Application Under Review",
      message: `Your loan application ${loan.loanId} ($${loan.amount.toFixed(2)}) has completed initial staff screening and is undergoing executive review.`,
      type: NotificationType.LOAN,
      relatedLoanId: loan.loanId,
      link: "/dashboard/customer/loans",
    }).catch(console.error);

    res.json({
      success: true,
      message: `Loan application ${loan.loanId} transitioned to 'UNDER REVIEW' and forwarded to Executive Admin.`,
    });
  } catch (error) {
    next(error);
  }
};
