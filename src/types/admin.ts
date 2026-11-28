export interface AdminOverviewStats {
  totalCustomers: number;
  totalAccounts: number;
  totalBankBalance: number;
  totalDeposits: number;
  totalWithdrawals: number;
  totalTransactions: number;
  pendingLoans: number;
  pendingStaff: number;
  flaggedTransactionsCount: number;
}

export interface AdminRecentActivity {
  recentTransactions: {
    id: string;
    transactionId: string;
    accountNumber: string;
    type: string;
    amount: number;
    status: string;
    date: string;
  }[];
  recentCustomers: {
    id: string;
    fullName: string;
    email: string;
    phoneNumber?: string;
    accountStatus: string;
    createdAt: string;
  }[];
  pendingStaff: {
    id: string;
    fullName: string;
    email: string;
    role: string;
    accountStatus: string;
    createdAt: string;
  }[];
  pendingLoans: {
    id: string;
    loanId: string;
    customerName: string;
    loanType: string;
    amount: number;
    status: string;
    createdAt: string;
  }[];
}

export interface AdminAnalyticsData {
  monthlyTransactionVolume: {
    month: string;
    depositAmount: number;
    withdrawalAmount: number;
    transferAmount: number;
    totalVolume: number;
  }[];
  depositVsWithdrawal: {
    totalDeposited: number;
    totalWithdrawn: number;
    netCashflow: number;
  };
  accountDistribution: {
    type: string;
    count: number;
    totalBalance: number;
  }[];
  loanApprovalStats: {
    status: string;
    count: number;
    totalAmount: number;
  }[];
  monthlyBankingActivity: {
    month: string;
    newCustomers: number;
    transactionsCount: number;
    loansRequested: number;
  }[];
}
