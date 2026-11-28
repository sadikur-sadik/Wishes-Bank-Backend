import { Response, NextFunction } from "express";
import { AuthenticatedRequest } from "../middlewares/auth.middleware";
import { getDb } from "../config/db";
import { ObjectId } from "mongodb";
import {
  TransactionType,
  TransactionStatus,
  RequestStatus,
  LoanStatus,
  ITransaction,
  IDepositRequest,
  IWithdrawalRequest,
  ILoan,
} from "../types/customer";
import { IBankAccount } from "../types/account";
import { IUser, UserRole } from "../types/user";
import { createNotification, notifyRole } from "../services/notification.service";
import { NotificationType } from "../types/notification";


/**
 * GET /customer/overview
 * Real aggregated financial data for customer dashboard
 */
export const getCustomerOverview = async (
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

    // 1. Fetch user accounts
    const accounts = await db
      .collection<IBankAccount>("accounts")
      .find({ userId })
      .toArray();

    const totalBalance = accounts.reduce(
      (sum, acc) => sum + (Number(acc.availableBalance) || 0),
      0
    );

    // 2. Fetch all user transactions
    const allTransactions = await db
      .collection<ITransaction>("transactions")
      .find({ userId })
      .sort({ createdAt: -1 })
      .toArray();

    // Summary calculations
    let totalDeposits = 0;
    let totalWithdrawals = 0;

    allTransactions.forEach((txn) => {
      if (txn.status === TransactionStatus.COMPLETED) {
        if (
          txn.type === TransactionType.DEPOSIT ||
          (txn.type === TransactionType.TRANSFER && txn.receiverAccount?.accountNumber)
        ) {
          totalDeposits += txn.amount || 0;
        }
        if (
          txn.type === TransactionType.WITHDRAWAL ||
          (txn.type === TransactionType.TRANSFER && txn.senderAccount?.accountNumber)
        ) {
          totalWithdrawals += txn.amount || 0;
        }
      }
    });

    // 3. Fetch active loans
    const loans = await db
      .collection<ILoan>("loans")
      .find({ userId })
      .toArray();

    const activeLoansCount = loans.filter(
      (l) => l.status === LoanStatus.ACTIVE || l.status === LoanStatus.APPROVED
    ).length;

    const totalActiveLoanBalance = loans
      .filter((l) => l.status === LoanStatus.ACTIVE || l.status === LoanStatus.APPROVED)
      .reduce((sum, l) => sum + (l.remainingBalance ?? l.amount ?? 0), 0);

    // 4. Monthly aggregates for last 6 months
    const monthlySpending: { month: string; amount: number }[] = [];
    const monthlyDeposits: { month: string; amount: number }[] = [];
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const mLabel = `${monthNames[d.getMonth()]} ${d.getFullYear() % 100}`;
      const year = d.getFullYear();
      const month = d.getMonth();

      let spendingSum = 0;
      let depositSum = 0;

      allTransactions.forEach((t) => {
        const tDate = new Date(t.createdAt);
        if (
          tDate.getFullYear() === year &&
          tDate.getMonth() === month &&
          t.status === TransactionStatus.COMPLETED
        ) {
          if (t.type === TransactionType.WITHDRAWAL || t.type === TransactionType.TRANSFER) {
            spendingSum += t.amount || 0;
          }
          if (t.type === TransactionType.DEPOSIT) {
            depositSum += t.amount || 0;
          }
        }
      });

      monthlySpending.push({ month: mLabel, amount: spendingSum });
      monthlyDeposits.push({ month: mLabel, amount: depositSum });
    }

    // 5. Transaction distribution
    const distributionMap: Record<string, { count: number; volume: number }> = {
      Deposits: { count: 0, volume: 0 },
      Withdrawals: { count: 0, volume: 0 },
      Transfers: { count: 0, volume: 0 },
      Loans: { count: 0, volume: 0 },
    };

    allTransactions.forEach((t) => {
      if (t.type === TransactionType.DEPOSIT) {
        distributionMap.Deposits.count++;
        distributionMap.Deposits.volume += t.amount || 0;
      } else if (t.type === TransactionType.WITHDRAWAL) {
        distributionMap.Withdrawals.count++;
        distributionMap.Withdrawals.volume += t.amount || 0;
      } else if (t.type === TransactionType.TRANSFER) {
        distributionMap.Transfers.count++;
        distributionMap.Transfers.volume += t.amount || 0;
      } else {
        distributionMap.Loans.count++;
        distributionMap.Loans.volume += t.amount || 0;
      }
    });

    const recentTransactions = allTransactions.slice(0, 5).map((t) => ({
      id: t._id?.toString() || t.transactionId,
      transactionId: t.transactionId,
      type: t.type,
      amount: t.amount,
      status: t.status,
      description: t.description,
      date: t.createdAt,
    }));

    res.json({
      success: true,
      data: {
        summary: {
          totalBalance,
          totalDeposits,
          totalWithdrawals,
          activeLoans: activeLoansCount,
          totalActiveLoanBalance,
        },
        accounts: accounts.map((acc) => ({
          id: acc._id?.toString(),
          accountNumber: acc.accountNumber,
          accountType: acc.accountType,
          availableBalance: acc.availableBalance,
          currency: acc.currency,
          accountStatus: acc.accountStatus,
          openedAt: acc.openedAt,
          dailyTransferLimit: acc.dailyTransferLimit || 10000,
        })),
        recentTransactions,
        hasTransactions: allTransactions.length > 0,
        charts: {
          monthlySpending,
          monthlyDeposits,
          distribution: [
            { category: "Deposits", count: distributionMap.Deposits.count, volume: distributionMap.Deposits.volume },
            { category: "Withdrawals", count: distributionMap.Withdrawals.count, volume: distributionMap.Withdrawals.volume },
            { category: "Transfers", count: distributionMap.Transfers.count, volume: distributionMap.Transfers.volume },
            { category: "Loans", count: distributionMap.Loans.count, volume: distributionMap.Loans.volume },
          ],
        },
      },
    });
  } catch (error) {
    next(error);
  }
};


/**
 * POST /customer/transfers
 * Transfer money between own accounts or to another customer
 */
export const transferFunds = async (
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

    const {
      senderAccountNumber,
      recipientAccountNumber,
      amount,
      description,
      transactionPin,
    } = req.body;

    const transferAmount = Number(amount);
    if (!transferAmount || transferAmount <= 0 || isNaN(transferAmount)) {
      res.status(400).json({ success: false, message: "Valid transfer amount is required" });
      return;
    }

    if (!senderAccountNumber || !recipientAccountNumber) {
      res.status(400).json({
        success: false,
        message: "Both sender and recipient account numbers are required",
      });
      return;
    }

    if (senderAccountNumber === recipientAccountNumber) {
      res.status(400).json({
        success: false,
        message: "Sender and recipient accounts cannot be identical",
      });
      return;
    }

    if (!transactionPin || transactionPin.trim().length !== 4) {
      res.status(400).json({
        success: false,
        message: "A valid 4-digit Transaction PIN is required for authorization",
      });
      return;
    }

    const db = getDb();

    // 1. Verify Transaction PIN against Customer Profile (Demo Default: 1234)
    let userQuery: any = { _id: userId };
    if (ObjectId.isValid(userId)) {
      userQuery = { _id: new ObjectId(userId) };
    }
    const user = await db.collection<IUser>("users").findOne(userQuery);
    const expectedPin = user?.transactionPin || "1234";

    if (transactionPin.trim() !== expectedPin) {
      res.status(401).json({
        success: false,
        message: "Invalid transaction PIN. Authorization failed.",
      });
      return;
    }

    // 2. Duplicate Transaction Prevention: Block identical transfers within a 5-second idempotency window
    const fiveSecondsAgo = new Date(Date.now() - 5000).toISOString();
    const recentDuplicate = await db.collection<ITransaction>("transactions").findOne({
      userId,
      accountNumber: senderAccountNumber,
      "receiverAccount.accountNumber": recipientAccountNumber,
      amount: transferAmount,
      status: TransactionStatus.COMPLETED,
      createdAt: { $gte: fiveSecondsAgo },
    });

    if (recentDuplicate) {
      res.status(409).json({
        success: false,
        message: "Duplicate transaction attempt detected. Please wait before retrying.",
      });
      return;
    }

    // 3. Verify Sender Account belongs to authenticated customer and is ACTIVE
    const senderAccount = await db
      .collection<IBankAccount>("accounts")
      .findOne({ accountNumber: senderAccountNumber, userId });

    if (!senderAccount) {
      res.status(404).json({
        success: false,
        message: "Sender account not found or does not belong to you",
      });
      return;
    }

    if (senderAccount.accountStatus !== "ACTIVE") {
      res.status(400).json({
        success: false,
        message: `Sender account is currently ${senderAccount.accountStatus} and cannot originate transfers`,
      });
      return;
    }

    if (senderAccount.availableBalance < transferAmount) {
      res.status(400).json({
        success: false,
        message: `Insufficient balance. Available balance is $${senderAccount.availableBalance.toFixed(2)}`,
      });
      return;
    }

    // 4. Verify Daily Transfer Limit (Cumulative for today)
    const dailyLimit = senderAccount.dailyTransferLimit || 10000;
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const todayTransfers = await db
      .collection<ITransaction>("transactions")
      .find({
        accountNumber: senderAccountNumber,
        type: TransactionType.TRANSFER,
        status: TransactionStatus.COMPLETED,
        createdAt: { $gte: startOfToday.toISOString() },
      })
      .toArray();

    const cumulativeTransferredToday = todayTransfers.reduce((acc, t) => acc + (t.amount || 0), 0);

    if (cumulativeTransferredToday + transferAmount > dailyLimit) {
      res.status(400).json({
        success: false,
        message: `Transfer exceeds daily transfer limit of $${dailyLimit.toLocaleString()}. Today's utilized limit: $${cumulativeTransferredToday.toLocaleString()}`,
      });
      return;
    }

    // 5. Verify Recipient Account exists and is eligible
    const recipientAccount = await db
      .collection<IBankAccount>("accounts")
      .findOne({ accountNumber: recipientAccountNumber });

    if (!recipientAccount) {
      res.status(404).json({
        success: false,
        message: "Recipient account number does not exist within Wishes Bank LTD",
      });
      return;
    }

    if (recipientAccount.accountStatus !== "ACTIVE") {
      res.status(400).json({
        success: false,
        message: "Recipient account is not active and cannot receive funds",
      });
      return;
    }

    // 6. Execute atomic balance updates with compensation protection
    const now = new Date();
    const nowIso = now.toISOString();
    const transactionId = `TXN-${Date.now().toString().slice(-6)}-${Math.floor(1000 + Math.random() * 9000)}`;
    const reference = `REF-WB-${Date.now().toString(36).toUpperCase()}`;

    let senderDebited = false;
    try {
      // Atomic conditional decrement to guarantee zero overdraft
      const debitResult = await db.collection<IBankAccount>("accounts").updateOne(
        { _id: senderAccount._id, availableBalance: { $gte: transferAmount } },
        {
          $inc: { availableBalance: -transferAmount },
          $set: { updatedAt: now },
        }
      );

      if (debitResult.matchedCount === 0 || debitResult.modifiedCount === 0) {
        res.status(400).json({
          success: false,
          message: "Transfer failed: Insufficient available balance at processing time.",
        });
        return;
      }
      senderDebited = true;

      // Credit recipient account
      await db.collection<IBankAccount>("accounts").updateOne(
        { _id: recipientAccount._id },
        {
          $inc: { availableBalance: transferAmount },
          $set: { updatedAt: now },
        }
      );

      // 7. Record sender debit transaction record
      const senderTxn: ITransaction = {
        transactionId,
        userId,
        accountId: senderAccount._id?.toString() || "",
        accountNumber: senderAccount.accountNumber,
        type: TransactionType.TRANSFER,
        amount: transferAmount,
        fee: 0,
        institutionalFee: 0,
        status: TransactionStatus.COMPLETED,
        description: description || `Transfer to ${recipientAccountNumber}`,
        reference,
        senderAccount: {
          accountNumber: senderAccount.accountNumber,
        },
        receiverAccount: {
          accountNumber: recipientAccount.accountNumber,
        },
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await db.collection<ITransaction>("transactions").insertOne(senderTxn);

      // 8. Always record corresponding double-entry credit ledger record on recipient account
      const recipientTxnId = `TXN-IN-${Date.now().toString().slice(-6)}-${Math.floor(1000 + Math.random() * 9000)}`;
      const recipientTxn: ITransaction = {
        transactionId: recipientTxnId,
        userId: recipientAccount.userId,
        accountId: recipientAccount._id?.toString() || "",
        accountNumber: recipientAccount.accountNumber,
        type: TransactionType.TRANSFER,
        amount: transferAmount,
        fee: 0,
        institutionalFee: 0,
        status: TransactionStatus.COMPLETED,
        description:
          recipientAccount.userId === userId
            ? `Internal transfer from ${senderAccount.accountNumber}: ${description || "Account transfer"}`
            : `Received from ${senderAccount.accountNumber}: ${description || "Direct transfer"}`,
        reference,
        senderAccount: {
          accountNumber: senderAccount.accountNumber,
        },
        receiverAccount: {
          accountNumber: recipientAccount.accountNumber,
        },
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await db.collection<ITransaction>("transactions").insertOne(recipientTxn);

      // Dispatch Transfer Notifications
      createNotification({
        userId,
        title: "Fund Transfer Debited",
        message: `Successfully transferred $${transferAmount.toFixed(2)} to ${recipientAccount.accountNumber}.`,
        type: NotificationType.TRANSFER,
        relatedTransactionId: transactionId,
        relatedAccountId: senderAccount._id?.toString(),
        link: "/dashboard/customer/transactions",
      }).catch(console.error);

      createNotification({
        userId: recipientAccount.userId,
        title: "Incoming Transfer Credited",
        message: `Received $${transferAmount.toFixed(2)} from account ${senderAccount.accountNumber}.`,
        type: NotificationType.TRANSFER,
        relatedTransactionId: recipientTxnId,
        relatedAccountId: recipientAccount._id?.toString(),
        link: "/dashboard/customer/transactions",
      }).catch(console.error);

      res.status(200).json({
        success: true,
        message: "Fund transfer executed successfully",
        data: {
          transactionId,
          reference,
          amount: transferAmount,
          senderAccountNumber: senderAccount.accountNumber,
          recipientAccountNumber: recipientAccount.accountNumber,
          newBalance: senderAccount.availableBalance - transferAmount,
          timestamp: nowIso,
        },
      });
    } catch (txError) {
      // Compensate/revert sender balance if debit occurred but subsequent operations failed
      if (senderDebited) {
        await db.collection<IBankAccount>("accounts").updateOne(
          { _id: senderAccount._id },
          {
            $inc: { availableBalance: transferAmount },
            $set: { updatedAt: new Date() },
          }
        );
      }
      throw txError;
    }
  } catch (error) {
    next(error);
  }
};


/**
 * GET /customer/deposits
 * List customer deposit requests
 */
export const getDepositRequests = async (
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
    const requests = await db
      .collection<IDepositRequest>("deposit_requests")
      .find({ userId })
      .sort({ createdAt: -1 })
      .toArray();

    res.json({
      success: true,
      data: requests.map((r) => ({
        id: r._id?.toString(),
        requestId: r.requestId,
        accountNumber: r.accountNumber,
        amount: r.amount,
        description: r.description,
        status: r.status,
        requestDate: r.requestDate || r.createdAt,
        processedAt: r.processedAt,
        adminNote: r.adminNote,
      })),
    });
  } catch (error) {
    next(error);
  }
};


/**
 * POST /customer/deposits
 * Submit a new deposit request
 */
export const createDepositRequest = async (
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

    const { accountNumber, amount, description } = req.body;
    const depositAmount = Number(amount);

    if (!accountNumber) {
      res.status(400).json({ success: false, message: "Target account number is required" });
      return;
    }

    if (!depositAmount || depositAmount <= 0 || isNaN(depositAmount)) {
      res.status(400).json({ success: false, message: "Valid deposit amount is required" });
      return;
    }

    const db = getDb();
    const account = await db
      .collection<IBankAccount>("accounts")
      .findOne({ accountNumber, userId });

    if (!account) {
      res.status(404).json({
        success: false,
        message: "Account not found or does not belong to you",
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const requestId = `DEP-${Date.now().toString().slice(-6)}-${Math.floor(1000 + Math.random() * 9000)}`;

    const newRequest: IDepositRequest = {
      requestId,
      userId,
      accountId: account._id?.toString() || "",
      accountNumber: account.accountNumber,
      amount: depositAmount,
      description: description || "Customer deposit request",
      status: RequestStatus.PENDING,
      requestDate: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const insertResult = await db.collection<IDepositRequest>("deposit_requests").insertOne(newRequest);

    // Dispatch Deposit Request Notifications
    createNotification({
      userId,
      title: "Deposit Request Submitted",
      message: `Your deposit request of $${depositAmount.toFixed(2)} for account ${account.accountNumber} has been queued for officer review.`,
      type: NotificationType.DEPOSIT,
      relatedAccountId: account._id?.toString(),
      link: "/dashboard/customer/deposits",
    }).catch(console.error);

    notifyRole(UserRole.STAFF, {
      title: "New Pending Deposit",
      message: `Deposit request ${requestId} ($${depositAmount.toFixed(2)}) submitted for review on account ${account.accountNumber}.`,
      type: NotificationType.DEPOSIT,
      link: "/dashboard/staff/transactions",
    }).catch(console.error);

    res.status(201).json({
      success: true,
      message: "Deposit request submitted successfully for officer review",
      data: {
        id: insertResult.insertedId.toString(),
        requestId,
        accountNumber: account.accountNumber,
        amount: depositAmount,
        status: RequestStatus.PENDING,
        createdAt: nowIso,
      },
    });
  } catch (error) {
    next(error);
  }
};


/**
 * GET /customer/withdrawals
 * List customer withdrawal requests
 */
export const getWithdrawalRequests = async (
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
    const requests = await db
      .collection<IWithdrawalRequest>("withdrawal_requests")
      .find({ userId })
      .sort({ createdAt: -1 })
      .toArray();

    res.json({
      success: true,
      data: requests.map((r) => ({
        id: r._id?.toString(),
        requestId: r.requestId,
        accountNumber: r.accountNumber,
        amount: r.amount,
        description: r.description,
        status: r.status,
        requestDate: r.requestDate || r.createdAt,
        processedAt: r.processedAt,
        adminNote: r.adminNote,
      })),
    });
  } catch (error) {
    next(error);
  }
};


/**
 * POST /customer/withdrawals
 * Submit a new withdrawal request
 */
export const createWithdrawalRequest = async (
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

    const { accountNumber, amount, description } = req.body;
    const withdrawAmount = Number(amount);

    if (!accountNumber) {
      res.status(400).json({ success: false, message: "Debit account number is required" });
      return;
    }

    if (!withdrawAmount || withdrawAmount <= 0 || isNaN(withdrawAmount)) {
      res.status(400).json({ success: false, message: "Valid withdrawal amount is required" });
      return;
    }

    const db = getDb();
    const account = await db
      .collection<IBankAccount>("accounts")
      .findOne({ accountNumber, userId });

    if (!account) {
      res.status(404).json({
        success: false,
        message: "Account not found or does not belong to you",
      });
      return;
    }

    if (account.accountStatus !== "ACTIVE") {
      res.status(400).json({
        success: false,
        message: `Account is currently ${account.accountStatus} and cannot process withdrawals`,
      });
      return;
    }

    if (account.availableBalance < withdrawAmount) {
      res.status(400).json({
        success: false,
        message: `Insufficient available funds. Current balance is $${account.availableBalance.toFixed(2)}`,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const requestId = `WTH-${Date.now().toString().slice(-6)}-${Math.floor(1000 + Math.random() * 9000)}`;

    const newRequest: IWithdrawalRequest = {
      requestId,
      userId,
      accountId: account._id?.toString() || "",
      accountNumber: account.accountNumber,
      amount: withdrawAmount,
      description: description || "Customer withdrawal request",
      status: RequestStatus.PENDING,
      requestDate: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const insertResult = await db.collection<IWithdrawalRequest>("withdrawal_requests").insertOne(newRequest);

    // Dispatch Withdrawal Request Notifications
    createNotification({
      userId,
      title: "Withdrawal Request Submitted",
      message: `Your withdrawal request of $${withdrawAmount.toFixed(2)} from account ${account.accountNumber} has been queued for officer review.`,
      type: NotificationType.WITHDRAWAL,
      relatedAccountId: account._id?.toString(),
      link: "/dashboard/customer/withdrawals",
    }).catch(console.error);

    notifyRole(UserRole.STAFF, {
      title: "New Pending Withdrawal",
      message: `Withdrawal request ${requestId} ($${withdrawAmount.toFixed(2)}) submitted for review on account ${account.accountNumber}.`,
      type: NotificationType.WITHDRAWAL,
      link: "/dashboard/staff/transactions",
    }).catch(console.error);

    res.status(201).json({
      success: true,
      message: "Withdrawal request submitted successfully for officer review",
      data: {
        id: insertResult.insertedId.toString(),
        requestId,
        accountNumber: account.accountNumber,
        amount: withdrawAmount,
        status: RequestStatus.PENDING,
        createdAt: nowIso,
      },
    });
  } catch (error) {
    next(error);
  }
};


/**
 * GET /customer/transactions
 * Complete transaction history with backend search, filters, and pagination
 */
export const getTransactions = async (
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

    const {
      search,
      type,
      status,
      startDate,
      endDate,
      page = "1",
      limit = "10",
    } = req.query;

    const query: Record<string, unknown> = { userId };

    if (search && typeof search === "string" && search.trim() !== "") {
      query.$or = [
        { transactionId: { $regex: search.trim(), $options: "i" } },
        { description: { $regex: search.trim(), $options: "i" } },
        { reference: { $regex: search.trim(), $options: "i" } },
        { accountNumber: { $regex: search.trim(), $options: "i" } },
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
          type: t.type,
          amount: t.amount,
          fee: t.fee ?? t.institutionalFee ?? 0,
          institutionalFee: t.institutionalFee ?? t.fee ?? 0,
          status: t.status,
          description: t.description,
          reference: t.reference,
          accountNumber: t.accountNumber,
          senderAccount: t.senderAccount,
          receiverAccount: t.receiverAccount,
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
 * GET /customer/transactions/:id
 * Single transaction detail for receipt generation
 */
export const getTransactionById = async (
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
    const query: Record<string, unknown> = { userId };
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

    res.json({
      success: true,
      data: {
        id: transaction._id?.toString(),
        transactionId: transaction.transactionId,
        type: transaction.type,
        amount: transaction.amount,
        fee: transaction.fee ?? transaction.institutionalFee ?? 0,
        institutionalFee: transaction.institutionalFee ?? transaction.fee ?? 0,
        status: transaction.status,
        description: transaction.description,
        reference: transaction.reference,
        accountNumber: transaction.accountNumber,
        senderAccount: transaction.senderAccount,
        receiverAccount: transaction.receiverAccount,
        date: transaction.createdAt,
      },
    });
  } catch (error) {
    next(error);
  }
};


/**
 * GET /customer/loans
 * List customer loans and schedules
 */
export const getLoans = async (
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
    const loans = await db
      .collection<ILoan>("loans")
      .find({ userId })
      .sort({ createdAt: -1 })
      .toArray();

    res.json({
      success: true,
      data: loans.map((l) => ({
        id: l._id?.toString(),
        loanId: l.loanId,
        loanType: l.loanType,
        amount: l.amount,
        durationMonths: l.durationMonths,
        monthlyIncome: l.monthlyIncome,
        employmentStatus: l.employmentStatus,
        description: l.description,
        status: l.status,
        interestRate: l.interestRate || 5.5,
        remainingBalance: l.remainingBalance !== undefined ? l.remainingBalance : l.amount,
        monthlyInstallment: l.monthlyInstallment || Math.round((l.amount / l.durationMonths) * 1.05),
        repaymentSchedule: l.repaymentSchedule || [],
        createdAt: l.createdAt,
      })),
    });
  } catch (error) {
    next(error);
  }
};


/**
 * POST /customer/loans
 * Submit a loan application
 */
export const createLoanApplication = async (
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

    const {
      loanType,
      amount,
      durationMonths,
      monthlyIncome,
      employmentStatus,
      description,
    } = req.body;

    const loanAmount = Number(amount);
    const duration = parseInt(durationMonths, 10);
    const income = Number(monthlyIncome);

    if (!loanType) {
      res.status(400).json({ success: false, message: "Loan type is required" });
      return;
    }

    if (!loanAmount || loanAmount < 500) {
      res.status(400).json({ success: false, message: "Minimum loan amount is $500" });
      return;
    }

    if (!duration || duration < 3 || duration > 360) {
      res.status(400).json({ success: false, message: "Duration must be between 3 and 360 months" });
      return;
    }

    if (!income || income <= 0) {
      res.status(400).json({ success: false, message: "Valid monthly income is required" });
      return;
    }

    const nowIso = new Date().toISOString();
    const loanId = `LN-${Date.now().toString().slice(-6)}-${Math.floor(1000 + Math.random() * 9000)}`;
    const interestRate = 5.5; // Fixed 5.5% APR standard
    const monthlyInstallment = Math.round(((loanAmount * (1 + interestRate / 100)) / duration) * 100) / 100;

    // Generate full repayment schedule for all installments
    const repaymentSchedule = [];
    for (let i = 1; i <= duration; i++) {
      const d = new Date();
      d.setMonth(d.getMonth() + i);
      repaymentSchedule.push({
        installmentNumber: i,
        dueDate: d.toISOString(),
        amount: monthlyInstallment,
        status: "PENDING" as const,
      });
    }

    const newLoan: ILoan = {
      loanId,
      userId,
      loanType,
      amount: loanAmount,
      durationMonths: duration,
      monthlyIncome: income,
      employmentStatus: employmentStatus || "Employed",
      description: description || "Loan financing application",
      status: LoanStatus.PENDING,
      interestRate,
      remainingBalance: loanAmount,
      monthlyInstallment,
      repaymentSchedule,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const db = getDb();
    const insertResult = await db.collection<ILoan>("loans").insertOne(newLoan);

    // Dispatch Loan Application Notifications
    createNotification({
      userId,
      title: "Loan Application Received",
      message: `Your application for a $${loanAmount.toLocaleString()} ${loanType} loan (${loanId}) has been received and queued for review.`,
      type: NotificationType.LOAN,
      relatedLoanId: loanId,
      link: "/dashboard/customer/loans",
    }).catch(console.error);

    notifyRole(UserRole.STAFF, {
      title: "New Loan Application",
      message: `New loan application ${loanId} ($${loanAmount.toLocaleString()}) submitted for underwriting review.`,
      type: NotificationType.LOAN,
      relatedLoanId: loanId,
      link: "/dashboard/staff/loans",
    }).catch(console.error);

    res.status(201).json({
      success: true,
      message: "Loan application submitted successfully. It is now pending under institutional review.",
      data: {
        id: insertResult.insertedId.toString(),
        loanId,
        loanType,
        amount: loanAmount,
        monthlyInstallment,
        status: LoanStatus.PENDING,
        createdAt: nowIso,
      },
    });
  } catch (error) {
    next(error);
  }
};


/**
 * POST /customer/loans/:id/repay
 * Process a loan repayment installment
 */
export const repayLoan = async (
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

    const { id } = req.params;
    if (!id) {
      res.status(400).json({ success: false, message: "Loan ID is required" });
      return;
    }

    const { accountId } = req.body;

    const loanIdStr = typeof id === "string" ? id : String(id);

    const db = getDb();
    const loansCol = db.collection<ILoan>("loans");
    const accountsCol = db.collection<IBankAccount>("accounts");
    const txCol = db.collection<ITransaction>("transactions");

    // 1. Load the loan — must belong to this customer
    const loanQuery: Record<string, unknown> = { userId };
    if (ObjectId.isValid(loanIdStr)) {
      loanQuery.$or = [{ _id: new ObjectId(loanIdStr) }, { loanId: loanIdStr }];
    } else {
      loanQuery.loanId = loanIdStr;
    }

    const loan = await loansCol.findOne(loanQuery);
    if (!loan) {
      res.status(404).json({ success: false, message: "Loan not found" });
      return;
    }

    if (loan.status !== LoanStatus.ACTIVE) {
      res.status(400).json({
        success: false,
        message: `Only ACTIVE loans can be repaid. Current status: ${loan.status}`,
      });
      return;
    }

    // 2. Find the next unpaid installment
    const schedule = loan.repaymentSchedule || [];
    const nextPending = schedule.find((s) => s.status === "PENDING");
    if (!nextPending) {
      res.status(400).json({
        success: false,
        message: "No pending installments found. The loan may already be fully repaid.",
      });
      return;
    }

    const repayAmount = nextPending.amount;

    // 3. Load the repayment account
    let account: IBankAccount | null = null;
    if (accountId) {
      account = ObjectId.isValid(accountId)
        ? await accountsCol.findOne({ _id: new ObjectId(accountId), userId })
        : await accountsCol.findOne({ accountNumber: accountId, userId });
    } else {
      account = await accountsCol.findOne({ userId, accountStatus: "ACTIVE" as any });
    }

    if (!account) {
      res.status(404).json({ success: false, message: "No valid account found for repayment" });
      return;
    }

    // 4. Duplicate repayment guard — same loan within 60 seconds
    const sixtySecondsAgo = new Date(Date.now() - 60_000).toISOString();
    const recentRepayment = await txCol.findOne({
      userId,
      type: TransactionType.LOAN_REPAYMENT,
      description: { $regex: loan.loanId },
      status: TransactionStatus.COMPLETED,
      createdAt: { $gte: sixtySecondsAgo },
    });

    if (recentRepayment) {
      res.status(409).json({
        success: false,
        message: "A repayment for this loan was just processed. Please wait before retrying.",
      });
      return;
    }

    // 5. Balance check
    if (account.availableBalance < repayAmount) {
      res.status(400).json({
        success: false,
        message: `Insufficient balance. Required: $${repayAmount.toFixed(2)}, Available: $${account.availableBalance.toFixed(2)}`,
      });
      return;
    }

    const nowIso = new Date().toISOString();

    // 6. Debit customer account atomically
    const debitResult = await accountsCol.updateOne(
      { _id: account._id, availableBalance: { $gte: repayAmount } },
      { $inc: { availableBalance: -repayAmount }, $set: { updatedAt: new Date() } }
    );

    if (debitResult.modifiedCount === 0) {
      res.status(400).json({
        success: false,
        message: "Insufficient balance — balance changed before debit was processed.",
      });
      return;
    }

    // 7. Mark this installment as PAID
    const updatedSchedule = schedule.map((s) =>
      s.installmentNumber === nextPending.installmentNumber
        ? { ...s, status: "PAID" as const }
        : s
    );

    // 8. Calculate new remaining balance
    const currentRemaining = loan.remainingBalance ?? loan.amount;
    const newRemaining = Math.max(0, Math.round((currentRemaining - repayAmount) * 100) / 100);

    // 9. Determine if all installments are now paid
    const allPaid = updatedSchedule.every((s) => s.status === "PAID");
    const finalRemaining = allPaid ? 0 : newRemaining;
    const newLoanStatus = allPaid ? LoanStatus.COMPLETED : LoanStatus.ACTIVE;

    // 10. Update loan document
    await loansCol.updateOne(loanQuery, {
      $set: {
        repaymentSchedule: updatedSchedule,
        remainingBalance: finalRemaining,
        status: newLoanStatus,
        updatedAt: nowIso,
      },
    });

    // 11. Record LOAN_REPAYMENT transaction
    const txId = `TX-${Date.now().toString().slice(-8)}-${Math.floor(1000 + Math.random() * 9000)}`;
    const repaymentTx: ITransaction = {
      transactionId: txId,
      userId,
      accountId: account._id?.toString() || "",
      accountNumber: account.accountNumber,
      type: TransactionType.LOAN_REPAYMENT,
      amount: repayAmount,
      fee: 0,
      status: TransactionStatus.COMPLETED,
      description: `Loan repayment #${nextPending.installmentNumber} for ${loan.loanId} (${loan.loanType})`,
      reference: loan.loanId,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await txCol.insertOne(repaymentTx);

    // 12. Notifications
    if (allPaid) {
      createNotification({
        userId,
        title: "Loan Fully Repaid",
        message: `Congratulations! Your loan ${loan.loanId} ($${loan.amount.toFixed(2)}) has been fully repaid.`,
        type: NotificationType.LOAN,
        relatedLoanId: loan.loanId,
        link: "/dashboard/customer/loans",
      }).catch(console.error);
    } else {
      createNotification({
        userId,
        title: "Loan Repayment Confirmed",
        message: `Installment #${nextPending.installmentNumber} of $${repayAmount.toFixed(2)} for loan ${loan.loanId} processed successfully.`,
        type: NotificationType.LOAN,
        relatedLoanId: loan.loanId,
        link: "/dashboard/customer/loans",
      }).catch(console.error);
    }

    res.json({
      success: true,
      message: allPaid
        ? `Loan ${loan.loanId} is now fully repaid and marked as COMPLETED.`
        : `Installment #${nextPending.installmentNumber} of $${repayAmount.toFixed(2)} processed successfully.`,
      data: {
        loanId: loan.loanId,
        transactionId: txId,
        installmentNumber: nextPending.installmentNumber,
        amountPaid: repayAmount,
        remainingBalance: finalRemaining,
        loanStatus: newLoanStatus,
        paidInstallments: updatedSchedule.filter((s) => s.status === "PAID").length,
        totalInstallments: updatedSchedule.length,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /customer/statements
 * Retrieve statements transactions with period filtering
 */
export const getStatements = async (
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

    const { accountId, startDate, endDate, format } = req.query;

    const db = getDb();

    // 1. Verify target account belongs to customer
    let account: IBankAccount | null = null;
    if (accountId && typeof accountId === "string" && accountId.trim() !== "") {
      if (ObjectId.isValid(accountId)) {
        account = await db
          .collection<IBankAccount>("accounts")
          .findOne({ _id: new ObjectId(accountId), userId });
      } else {
        account = await db
          .collection<IBankAccount>("accounts")
          .findOne({ accountNumber: accountId, userId });
      }
    } else {
      account = await db.collection<IBankAccount>("accounts").findOne({ userId });
    }

    if (!account) {
      res.status(404).json({ success: false, message: "Designated account not found" });
      return;
    }

    const query: Record<string, unknown> = {
      userId,
      accountNumber: account.accountNumber,
    };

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

    const transactions = await db
      .collection<ITransaction>("transactions")
      .find(query)
      .sort({ createdAt: -1 })
      .toArray();

    let totalInflow = 0;
    let totalOutflow = 0;

    transactions.forEach((t) => {
      if (t.status === TransactionStatus.COMPLETED) {
        if (t.type === TransactionType.DEPOSIT) {
          totalInflow += t.amount || 0;
        } else {
          totalOutflow += t.amount || 0;
        }
      }
    });

    if (format === "csv") {
      const headers = "Transaction ID,Date,Type,Description,Amount,Fee,Status,Reference\n";
      const rows = transactions
        .map(
          (t) =>
            `"${t.transactionId}","${t.createdAt}","${t.type}","${t.description.replace(/"/g, '""')}","${t.amount}","${t.fee || 0}","${t.status}","${t.reference || ""}"`
        )
        .join("\n");

      res.setHeader("Content-Type", "text/csv");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="statement-${account.accountNumber}.csv"`
      );
      res.send(headers + rows);
      return;
    }

    res.json({
      success: true,
      data: {
        account: {
          id: account._id?.toString(),
          accountNumber: account.accountNumber,
          accountType: account.accountType,
          availableBalance: account.availableBalance,
          currency: account.currency,
        },
        summary: {
          transactionCount: transactions.length,
          totalInflow,
          totalOutflow,
          netChange: totalInflow - totalOutflow,
        },
        transactions: transactions.map((t) => ({
          id: t._id?.toString(),
          transactionId: t.transactionId,
          type: t.type,
          amount: t.amount,
          fee: t.fee ?? t.institutionalFee ?? 0,
          institutionalFee: t.institutionalFee ?? t.fee ?? 0,
          status: t.status,
          description: t.description,
          reference: t.reference,
          date: t.createdAt,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
};
