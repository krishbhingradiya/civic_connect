import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { User, IUser } from '../models/User';
import { UserRole } from '../types';

declare global {
  namespace Express {
    interface Request {
      user?: IUser;
    }
  }
}

interface JwtPayload {
  userId: string;
  role: UserRole;
}

const USER_CACHE_TTL_MS = 15_000;
const USER_CACHE_MAX_SIZE = 500;
const authUserCache = new Map<string, { user: IUser; expiresAt: number }>();

/**
 * Invalidates the short-lived auth user cache after profile, password, or status changes.
 */
export function invalidateUserCache(userId: string) {
  authUserCache.delete(userId);
}

async function findActiveUserById(userId: string): Promise<IUser | null> {
  const useCache = env.NODE_ENV !== 'test';
  const now = Date.now();

  if (useCache) {
    const cached = authUserCache.get(userId);
    if (cached && cached.expiresAt > now) {
      return cached.user;
    }
    if (cached) {
      authUserCache.delete(userId);
    }
  }

  const user = (await User.findById(userId).lean()) as IUser | null;
  if (!user || !user.isActive) {
    authUserCache.delete(userId);
    return null;
  }

  if (useCache) {
    if (authUserCache.size >= USER_CACHE_MAX_SIZE) {
      const oldestKey = authUserCache.keys().next().value;
      if (oldestKey) authUserCache.delete(oldestKey);
    }
    authUserCache.set(userId, { user, expiresAt: now + USER_CACHE_TTL_MS });
  }

  return user;
}

export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: {
          code: 'UNAUTHORIZED',
          message: 'Access token required. Please sign in.',
        },
      });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, env.JWT_SECRET) as JwtPayload;

    const user = await findActiveUserById(decoded.userId);
    if (!user) {
      return res.status(401).json({
        success: false,
        error: {
          code: 'USER_INACTIVE',
          message: 'User account not found or disabled.',
        },
      });
    }

    req.user = user;
    next();
  } catch (error: any) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        error: {
          code: 'TOKEN_EXPIRED',
          message: 'Session expired. Please log in again.',
        },
      });
    }
    return res.status(401).json({
      success: false,
      error: {
        code: 'INVALID_TOKEN',
        message: 'Invalid session token.',
      },
    });
  }
}

// Optional Auth (for public citizen views that can be enriched if logged in)
export async function optionalAuthenticate(
  req: Request,
  _res: Response,
  next: NextFunction
) {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      const decoded = jwt.verify(token, env.JWT_SECRET) as JwtPayload;
      const user = await findActiveUserById(decoded.userId);
      if (user) {
        req.user = user;
      }
    }
  } catch (e) {
    // Ignore invalid optional tokens
  }
  next();
}

// Role Authorization Middleware
export function authorize(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Authentication required.' },
      });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: { code: 'FORBIDDEN', message: 'Insufficient permissions for this operation.' },
      });
    }
    next();
  };
}
