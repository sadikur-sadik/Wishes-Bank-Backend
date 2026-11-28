export interface StaffOverviewStats {
  totalCustomers: number;
  totalAccounts: number;
  pendingTransactions: number;
  pendingLoans: number;
}

export interface InternalLoanNote {
  id: string;
  content: string;
  staffName: string;
  staffEmail: string;
  createdAt: string;
}

export interface SuspiciousFlag {
  isFlagged: boolean;
  flaggedBy?: string;
  flagReason?: string;
  flaggedAt?: string;
}
