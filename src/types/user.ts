export enum UserRole {
  ADMIN = "ADMIN",
  STAFF = "STAFF",
  CUSTOMER = "CUSTOMER",
}

export enum AccountStatus {
  ACTIVE = "ACTIVE",
  PENDING = "PENDING",
  REJECTED = "REJECTED",
  INACTIVE = "INACTIVE",
  BLOCKED = "BLOCKED",
}

export interface IUser {
  _id?: any;
  fullName: string;
  email: string;
  password: string; // Stored simply as plain text per dummy academic project instructions
  role: UserRole;
  accountStatus: AccountStatus;
  phoneNumber?: string;
  address?: string;
  statusChangeReason?: string;
  profilePicture?: string;
  transactionPin?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface SafeUser {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  accountStatus: AccountStatus;
  phoneNumber?: string;
  profilePicture?: string;
}

export interface JwtPayload {
  id: string;
  email: string;
  role: UserRole;
  accountStatus: AccountStatus;
}
