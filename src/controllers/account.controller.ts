import { Response, NextFunction } from "express";
import { getDb } from "../config/db";
import { AuthenticatedRequest } from "../middlewares/auth.middleware";
import { IBankAccount, AccountType, BankAccountStatus, SafeBankAccount } from "../types/account";

/**
 * Generate a random formatted account number (e.g., WB-4892-8319-20)
 */
function generateAccountNumber(): string {
  const segment1 = Math.floor(1000 + Math.random() * 9000);
  const segment2 = Math.floor(1000 + Math.random() * 9000);
  const segment3 = Math.floor(10 + Math.random() * 90);
  return `WB-${segment1}-${segment2}-${segment3}`;
}

/**
 * Get all bank accounts belonging to the authenticated customer
 * If customer is new and has 0 accounts, bootstrap default checking & savings accounts.
 */
export const getMyAccounts = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user?.id) {
      res.status(401).json({ success: false, message: "Unauthenticated" });
      return;
    }

    const userId = req.user.id;
    const db = getDb();
    const accountsCol = db.collection<IBankAccount>("accounts");

    let accounts = await accountsCol.find({ userId }).sort({ openedAt: 1 }).toArray();

    // If new user has 0 accounts, seed default accounts
    if (accounts.length === 0) {
      const defaultAccounts: IBankAccount[] = [
        {
          userId,
          accountNumber: generateAccountNumber(),
          accountType: AccountType.SAVINGS,
          availableBalance: 24850.0,
          currency: "USD",
          accountStatus: BankAccountStatus.ACTIVE,
          openedAt: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000), // 45 days ago
          dailyTransferLimit: 10000,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          userId,
          accountNumber: generateAccountNumber(),
          accountType: AccountType.CURRENT,
          availableBalance: 12420.5,
          currency: "USD",
          accountStatus: BankAccountStatus.ACTIVE,
          openedAt: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000), // 15 days ago
          dailyTransferLimit: 25000,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ];

      await accountsCol.insertMany(defaultAccounts);
      accounts = await accountsCol.find({ userId }).sort({ openedAt: 1 }).toArray();
    }

    const formattedAccounts: SafeBankAccount[] = accounts.map((acc) => ({
      id: acc._id.toString(),
      accountNumber: acc.accountNumber,
      accountType: acc.accountType,
      availableBalance: acc.availableBalance,
      currency: acc.currency,
      accountStatus: acc.accountStatus,
      openedAt: acc.openedAt ? new Date(acc.openedAt).toISOString() : new Date().toISOString(),
      dailyTransferLimit: acc.dailyTransferLimit,
    }));

    res.status(200).json({
      success: true,
      accounts: formattedAccounts,
    });
  } catch (error) {
    next(error);
  }
};
