import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '../../../shared/types';
import { verifyFirebaseIdToken, type VerifiedAuthUser } from '../services/firebaseAdmin';

export interface AuthenticatedRequest extends Request {
  authUser?: VerifiedAuthUser;
}

export type TokenVerifier = (token: string) => Promise<VerifiedAuthUser | null>;

/**
 * Verifies Authorization: Bearer <Firebase ID token>.
 * Returns 401 on missing or invalid token.
 */
export function createRequireFirebaseAuth(verifier: TokenVerifier = verifyFirebaseIdToken) {
  return async function requireFirebaseAuth(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      return res.status(401).json({
        code: 'AUTH_REQUIRED',
        error: 'Authentication required. Please sign in and include a valid Bearer token.',
      });
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      return res.status(401).json({
        code: 'AUTH_INVALID_TOKEN',
        error: 'Missing authentication token.',
      });
    }

    const user = await verifier(token);
    if (!user) {
      return res.status(401).json({
        code: 'AUTH_INVALID_TOKEN',
        error: 'Your sign-in session could not be verified. Please sign in again.',
      });
    }

    req.authUser = user;
    return next();
  };
}

export const requireFirebaseAuth = createRequireFirebaseAuth();

/**
 * Ensures the caller is signed in with a non-anonymous, email-verified account.
 */
export function requireVerifiedUser(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const user = req.authUser;
  if (!user) {
    return res.status(401).json({
      code: 'AUTH_REQUIRED',
      error: 'Authentication required.',
    });
  }
  if (user.isAnonymous || !user.emailVerified) {
    return res.status(403).json({
      code: 'VERIFIED_ACCOUNT_REQUIRED',
      error: 'Please sign in with a verified Google or verified email account to perform this action.',
    });
  }
  return next();
}

/**
 * Restricts route access to callers whose Firebase custom claim `role` is in `allowedRoles`.
 */
export function requireRole(allowedRoles: UserRole[]) {
  return function roleGuard(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    const user = req.authUser;
    if (!user) {
      return res.status(401).json({
        code: 'AUTH_REQUIRED',
        error: 'Authentication required.',
      });
    }
    if (user.isAnonymous || !user.emailVerified || !allowedRoles.includes(user.role)) {
      return res.status(403).json({
        code: 'FORBIDDEN_ROLE',
        error: 'You do not have the required role permission for this action.',
      });
    }
    return next();
  };
}
