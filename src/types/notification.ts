export enum NotificationType {
  TRANSFER = "TRANSFER",
  DEPOSIT = "DEPOSIT",
  WITHDRAWAL = "WITHDRAWAL",
  LOAN = "LOAN",
  ACCOUNT = "ACCOUNT",
  SECURITY = "SECURITY",
  STAFF_ONBOARDING = "STAFF_ONBOARDING",
  SYSTEM = "SYSTEM",
}

export interface INotification {
  _id?: any;
  notificationId: string;
  userId: string;
  title: string;
  message: string;
  type: NotificationType;
  relatedTransactionId?: string;
  relatedLoanId?: string;
  relatedAccountId?: string;
  isRead: boolean;
  link?: string;
  createdAt: string;
  updatedAt: string;
}
