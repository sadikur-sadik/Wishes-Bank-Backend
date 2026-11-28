import { Router } from "express";
import { register, login, getMe, updateProfile } from "../controllers/auth.controller";
import {
  getAdminOverview,
  getAdminCustomers,
  getAdminCustomerDetails,
  updateCustomerStatus,
  getAdminAccounts,
  createAdminAccount,
  updateAccountStatus,
  updateAccountLimit,
  getAdminStaff,
  getStaffList,
  updateStaffApproval,
  updateStaffStatus,
  getAdminTransactions,
  getFlaggedTransactions,
  resolveFlaggedTransaction,
  getAdminLoans,
  reviewLoanDecision,
  disburseLoan,
  getAdminAnalytics,
} from "../controllers/admin.controller";
import { getMyAccounts } from "../controllers/account.controller";
import {
  getCustomerOverview,
  transferFunds,
  getDepositRequests,
  createDepositRequest,
  getWithdrawalRequests,
  createWithdrawalRequest,
  getTransactions,
  getTransactionById,
  getLoans,
  createLoanApplication,
  repayLoan,
  getStatements,
} from "../controllers/customer.controller";
import {
  getStaffOverview,
  getStaffCustomers,
  createStaffCustomer,
  getStaffCustomerDetails,
  getStaffAccounts,
  createStaffAccount,
  getStaffTransactions,
  getStaffPendingRequests,
  reviewStaffRequest,
  flagSuspiciousTransaction,
  getStaffLoans,
  getStaffLoanDetails,
  addStaffLoanNote,
  forwardStaffLoanToAdmin,
} from "../controllers/staff.controller";
import {
  getNotifications,
  getUnreadCount,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  deleteNotification,
} from "../controllers/notification.controller";
import { authenticate, requireRole } from "../middlewares/auth.middleware";
import { UserRole } from "../types/user";
import { isDatabaseConnected } from "../config/db";

const router = Router();

/**
 * Health Check API Endpoint
 */
router.get("/health", async (_req, res, next): Promise<void> => {
  try {
    const isConnected = await isDatabaseConnected();
    res.status(isConnected ? 200 : 503).json({
      success: isConnected,
      message: isConnected ? "Wishes Bank API is running" : "Database disconnected",
      database: isConnected ? "connected" : "disconnected",
    });
  } catch (error) {
    next(error);
  }
});

// Auth endpoints
router.post("/auth/register", register);
router.post("/auth/login", login);
router.get("/auth/me", authenticate, getMe);
router.patch("/auth/profile", authenticate, updateProfile);

// Admin Management Endpoints (Admin-only role)
router.get(
  "/admin/overview",
  authenticate,
  requireRole(UserRole.ADMIN),
  getAdminOverview
);

router.get(
  "/admin/customers",
  authenticate,
  requireRole(UserRole.ADMIN),
  getAdminCustomers
);

router.get(
  "/admin/customers/:id",
  authenticate,
  requireRole(UserRole.ADMIN),
  getAdminCustomerDetails
);

router.patch(
  "/admin/customers/:id/status",
  authenticate,
  requireRole(UserRole.ADMIN),
  updateCustomerStatus
);

router.get(
  "/admin/accounts",
  authenticate,
  requireRole(UserRole.ADMIN),
  getAdminAccounts
);

router.post(
  "/admin/accounts",
  authenticate,
  requireRole(UserRole.ADMIN),
  createAdminAccount
);

router.patch(
  "/admin/accounts/:id/status",
  authenticate,
  requireRole(UserRole.ADMIN),
  updateAccountStatus
);

router.patch(
  "/admin/accounts/:id/limit",
  authenticate,
  requireRole(UserRole.ADMIN),
  updateAccountLimit
);

router.get(
  "/admin/staff",
  authenticate,
  requireRole(UserRole.ADMIN),
  getAdminStaff
);

router.patch(
  "/admin/staff/:id/status",
  authenticate,
  requireRole(UserRole.ADMIN),
  updateStaffStatus
);

router.get(
  "/admin/staff-approvals",
  authenticate,
  requireRole(UserRole.ADMIN),
  getStaffList
);

router.patch(
  "/admin/staff-approvals",
  authenticate,
  requireRole(UserRole.ADMIN),
  updateStaffApproval
);

router.get(
  "/admin/transactions",
  authenticate,
  requireRole(UserRole.ADMIN),
  getAdminTransactions
);

router.get(
  "/admin/transactions/flagged",
  authenticate,
  requireRole(UserRole.ADMIN),
  getFlaggedTransactions
);

router.patch(
  "/admin/transactions/flagged/:id/resolve",
  authenticate,
  requireRole(UserRole.ADMIN),
  resolveFlaggedTransaction
);

router.get(
  "/admin/loans",
  authenticate,
  requireRole(UserRole.ADMIN),
  getAdminLoans
);

router.patch(
  "/admin/loans/:id/decision",
  authenticate,
  requireRole(UserRole.ADMIN),
  reviewLoanDecision
);

router.post(
  "/admin/loans/:id/disburse",
  authenticate,
  requireRole(UserRole.ADMIN),
  disburseLoan
);

router.get(
  "/admin/analytics",
  authenticate,
  requireRole(UserRole.ADMIN),
  getAdminAnalytics
);

// Customer Account & Banking Endpoints (Customer-only role)
router.get(
  "/customer/overview",
  authenticate,
  requireRole(UserRole.CUSTOMER),
  getCustomerOverview
);

router.get(
  "/customer/accounts",
  authenticate,
  requireRole(UserRole.CUSTOMER),
  getMyAccounts
);

router.post(
  "/customer/transfers",
  authenticate,
  requireRole(UserRole.CUSTOMER),
  transferFunds
);

router.get(
  "/customer/deposits",
  authenticate,
  requireRole(UserRole.CUSTOMER),
  getDepositRequests
);

router.post(
  "/customer/deposits",
  authenticate,
  requireRole(UserRole.CUSTOMER),
  createDepositRequest
);

router.get(
  "/customer/withdrawals",
  authenticate,
  requireRole(UserRole.CUSTOMER),
  getWithdrawalRequests
);

router.post(
  "/customer/withdrawals",
  authenticate,
  requireRole(UserRole.CUSTOMER),
  createWithdrawalRequest
);

router.get(
  "/customer/transactions",
  authenticate,
  requireRole(UserRole.CUSTOMER),
  getTransactions
);

router.get(
  "/customer/transactions/:id",
  authenticate,
  requireRole(UserRole.CUSTOMER),
  getTransactionById
);

router.get(
  "/customer/loans",
  authenticate,
  requireRole(UserRole.CUSTOMER),
  getLoans
);

router.post(
  "/customer/loans",
  authenticate,
  requireRole(UserRole.CUSTOMER),
  createLoanApplication
);

router.post(
  "/customer/loans/:id/repay",
  authenticate,
  requireRole(UserRole.CUSTOMER),
  repayLoan
);

router.get(
  "/customer/statements",
  authenticate,
  requireRole(UserRole.CUSTOMER),
  getStatements
);

// ===============================================
// STAFF OPERATIONAL PORTAL ENDPOINTS
// Protected by authenticate + requireRole(STAFF)
// ===============================================

router.get(
  "/staff/overview",
  authenticate,
  requireRole(UserRole.STAFF),
  getStaffOverview
);

router.get(
  "/staff/customers",
  authenticate,
  requireRole(UserRole.STAFF),
  getStaffCustomers
);

router.post(
  "/staff/customers",
  authenticate,
  requireRole(UserRole.STAFF),
  createStaffCustomer
);

router.get(
  "/staff/customers/:id",
  authenticate,
  requireRole(UserRole.STAFF),
  getStaffCustomerDetails
);

router.get(
  "/staff/accounts",
  authenticate,
  requireRole(UserRole.STAFF),
  getStaffAccounts
);

router.post(
  "/staff/accounts",
  authenticate,
  requireRole(UserRole.STAFF),
  createStaffAccount
);

router.get(
  "/staff/transactions",
  authenticate,
  requireRole(UserRole.STAFF),
  getStaffTransactions
);

router.get(
  "/staff/transactions/pending",
  authenticate,
  requireRole(UserRole.STAFF),
  getStaffPendingRequests
);

router.patch(
  "/staff/transactions/requests/:type/:id",
  authenticate,
  requireRole(UserRole.STAFF, UserRole.ADMIN),
  reviewStaffRequest
);

router.post(
  "/staff/transactions/:id/flag",
  authenticate,
  requireRole(UserRole.STAFF),
  flagSuspiciousTransaction
);

router.get(
  "/staff/loans",
  authenticate,
  requireRole(UserRole.STAFF),
  getStaffLoans
);

router.get(
  "/staff/loans/:id",
  authenticate,
  requireRole(UserRole.STAFF),
  getStaffLoanDetails
);

router.post(
  "/staff/loans/:id/notes",
  authenticate,
  requireRole(UserRole.STAFF),
  addStaffLoanNote
);

router.patch(
  "/staff/loans/:id/forward",
  authenticate,
  requireRole(UserRole.STAFF),
  forwardStaffLoanToAdmin
);

// Role guard check endpoint
router.get(
  "/customer/profile",
  authenticate,
  requireRole(UserRole.CUSTOMER),
  (_req, res) => {
    res.json({ success: true, message: "Welcome to Customer banking service." });
  }
);

// ==========================================
// NOTIFICATIONS API ROUTES (All Authenticated Users)
// ==========================================
router.get("/notifications", authenticate, getNotifications);
router.get("/notifications/unread-count", authenticate, getUnreadCount);
router.patch("/notifications/read-all", authenticate, markAllNotificationsAsRead);
router.patch("/notifications/:id/read", authenticate, markNotificationAsRead);
router.delete("/notifications/:id", authenticate, deleteNotification);

export default router;
