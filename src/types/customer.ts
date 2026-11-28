export enum TransactionType {
  DEPOSIT = "DEPOSIT",
  WITHDRAWAL = "WITHDRAWAL",
  TRANSFER = "TRANSFER",
  LOAN_DISBURSEMENT = "LOAN_DISBURSEMENT",
  LOAN_REPAYMENT = "LOAN_REPAYMENT",
}

export enum TransactionStatus {
  PENDING = "PENDING",
  COMPLETED = "COMPLETED",
  FAILED = "FAILED",
  REVERSED = "REVERSED",
}

export interface ITransaction {
  _id?: any;
  transactionId: string;
  userId: string;
  accountId: string;
  accountNumber: string;
  type: TransactionType;
  amount: number;
  fee: number;
  institutionalFee?: number;
  status: TransactionStatus;
  description: string;
  reference?: string;
  isFlagged?: boolean;
  flagReason?: string;
  flaggedBy?: string;
  flaggedAt?: string;
  senderAccount?: {
    accountNumber: string;
    accountHolder?: string;
  };
  receiverAccount?: {
    accountNumber: string;
    accountHolder?: string;
  };
  createdAt: string;
  updatedAt: string;
}

export enum RequestStatus {
  PENDING = "PENDING",
  APPROVED = "APPROVED",
  REJECTED = "REJECTED",
}

export interface IDepositRequest {
  _id?: any;
  requestId: string;
  userId: string;
  accountId: string;
  accountNumber: string;
  amount: number;
  description: string;
  status: RequestStatus;
  requestDate: string;
  processedAt?: string;
  adminNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IWithdrawalRequest {
  _id?: any;
  requestId: string;
  userId: string;
  accountId: string;
  accountNumber: string;
  amount: number;
  description: string;
  status: RequestStatus;
  requestDate: string;
  processedAt?: string;
  adminNote?: string;
  createdAt: string;
  updatedAt: string;
}

export enum LoanStatus {
  PENDING = "PENDING",
  UNDER_REVIEW = "UNDER_REVIEW",
  APPROVED = "APPROVED",
  REJECTED = "REJECTED",
  ACTIVE = "ACTIVE",
  COMPLETED = "COMPLETED",
}

export interface ILoanSchedule {
  installmentNumber: number;
  dueDate: string;
  amount: number;
  status: "PAID" | "PENDING";
}

export interface ILoan {
  _id?: any;
  loanId: string;
  userId: string;
  loanType: string;
  amount: number;
  durationMonths: number;
  monthlyIncome: number;
  employmentStatus: string;
  description: string;
  status: LoanStatus;
  interestRate?: number;
  customerName?: string;
  internalNotes?: any[];
  forwardedToAdmin?: boolean;
  adminDecisionNote?: string;
  disbursedAt?: string | Date;
  disbursedToAccount?: string;
  decidedBy?: string;
  decidedAt?: string | Date;
  remainingBalance?: number;
  monthlyInstallment?: number;
  repaymentSchedule?: ILoanSchedule[];
  createdAt: string;
  updatedAt: string;
}
