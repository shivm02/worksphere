import jwt from 'jsonwebtoken'; import crypto from 'node:crypto';
import { config } from '../config.js';
export type Claims = { sub: string; admin: boolean };
export const signAccess = (c: Claims) => jwt.sign(c, config.jwtSecret, { expiresIn: config.accessTtl as any });
export const verifyAccess = (t: string) => jwt.verify(t, config.jwtSecret) as Claims & jwt.JwtPayload;
export const newOpaque = () => crypto.randomBytes(32).toString('base64url');
export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
