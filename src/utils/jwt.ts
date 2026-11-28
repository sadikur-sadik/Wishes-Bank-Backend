import jwt from "jsonwebtoken";
import { JwtPayload } from "../types/user";

const JWT_SECRET = process.env.AUTH_SECRET || process.env.JWT_SECRET || "wishes_bank_super_secret_jwt_key_2026";
const JWT_EXPIRES_IN = "30d";

export const generateToken = (payload: JwtPayload): string => {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
};

export const verifyToken = (token: string): JwtPayload | null => {
  try {
    return jwt.verify(token, JWT_SECRET) as JwtPayload;
  } catch (error) {
    return null;
  }
};
