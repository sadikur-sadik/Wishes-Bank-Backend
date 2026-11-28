export enum AccountType {
  SAVINGS = "Savings Account",
  CURRENT = "Current Account",
  BUSINESS = "Business Account",
}

export enum BankAccountStatus {
  ACTIVE = "ACTIVE",
  DORMANT = "DORMANT",
  FROZEN = "FROZEN",
  CLOSED = "CLOSED",
  BLOCKED = "BLOCKED",
  INACTIVE = "INACTIVE",
}

export interface IBankAccount {
  _id?: any;
  userId: string; // references User ID
  accountNumber: string;
  accountType: AccountType;
  availableBalance: number;
  currency: string;
  accountStatus: BankAccountStatus;
  openedAt: Date;
  dailyTransferLimit: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface SafeBankAccount {
  id: string;
  accountNumber: string;
  accountType: AccountType;
  availableBalance: number;
  currency: string;
  accountStatus: BankAccountStatus;
  openedAt: string;
  dailyTransferLimit: number;
}
