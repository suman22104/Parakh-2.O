import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import type { Express, RequestHandler } from 'express';
import type { ServerConfig } from '../config/env';

export interface RateLimitOverrides {
  windowMs?: number;
  analyzeMax?: number;
  translateMax?: number;
  ttsMax?: number;
  analyzeImageMax?: number;
  vpaReportMax?: number;
}

const PREVIEW_ORIGIN_REGEX = /^https:\/\/ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i;

export function isAllowedCorsOrigin(origin: string | undefined, config: ServerConfig): boolean {
  if (!origin) return true;
  if (config.allowedOrigins.includes(origin)) return true;
  if (config.nodeEnv !== 'production' && PREVIEW_ORIGIN_REGEX.test(origin)) {
    return true;
  }
  return false;
}

export function createRateLimiters(overrides: RateLimitOverrides = {}): {
  analyzeLimiter: RequestHandler;
  translateLimiter: RequestHandler;
  ttsLimiter: RequestHandler;
  analyzeImageLimiter: RequestHandler;
  vpaReportLimiter: RequestHandler;
} {
  const windowMs = overrides.windowMs ?? 60 * 1000;

  const makeLimiter = (max: number, messageText: string) =>
    rateLimit({
      windowMs,
      max,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        code: 'RATE_LIMITED',
        error: messageText,
      },
    });

  return {
    analyzeLimiter: makeLimiter(
      overrides.analyzeMax ?? 45,
      'Too many check requests right now. Please wait a moment before trying again.'
    ),
    translateLimiter: makeLimiter(
      overrides.translateMax ?? 20,
      'Too many translation requests right now. Please wait a moment before trying again.'
    ),
    ttsLimiter: makeLimiter(
      overrides.ttsMax ?? 10,
      'Too many Read-Aloud speech requests right now. Please wait a moment before trying again.'
    ),
    analyzeImageLimiter: makeLimiter(
      overrides.analyzeImageMax ?? 10,
      'Too many image analysis requests right now. Please wait a minute before uploading another screenshot.'
    ),
    vpaReportLimiter: makeLimiter(
      overrides.vpaReportMax ?? 10,
      'Too many UPI reputation reports right now. Please wait a moment before reporting again.'
    ),
  };
}

export function applySecurityMiddleware(
  app: Express,
  config: ServerConfig,
  rateLimitOverrides?: RateLimitOverrides
) {
  app.set('trust proxy', 1);

  const isProd = config.nodeEnv === 'production';

  app.use(
    helmet({
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      contentSecurityPolicy: isProd
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: [
                "'self'",
                'https://apis.google.com',
                'https://www.gstatic.com',
                'https://*.firebaseapp.com',
              ],
              styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
              fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
              imgSrc: [
                "'self'",
                'data:',
                'blob:',
                'https://lh3.googleusercontent.com',
                'https://*.googleusercontent.com',
                'https://firebasestorage.googleapis.com',
                'https://storage.googleapis.com',
              ],
              mediaSrc: ["'self'", 'blob:', 'data:'],
              workerSrc: ["'self'", 'blob:'],
              connectSrc: [
                "'self'",
                'blob:',
                'data:',
                'https://*.googleapis.com',
                'https://*.firebaseio.com',
                'https://*.firebaseapp.com',
                'https://firestore.googleapis.com',
                'https://identitytoolkit.googleapis.com',
                'https://securetoken.googleapis.com',
                'https://firebasestorage.googleapis.com',
              ],
              frameSrc: [
                "'self'",
                'https://*.firebaseapp.com',
                'https://accounts.google.com',
              ],
              objectSrc: ["'none'"],
              baseUri: ["'self'"],
              frameAncestors: ["'self'"],
            },
          }
        : false,
      frameguard: isProd ? { action: 'sameorigin' } : false,
      crossOriginEmbedderPolicy: false,
    })
  );

  // Scoped CORS allowlist (never wildcard with credentials; dev preview regex disabled in production)
  app.use(
    cors({
      origin: (origin, callback) => {
        if (isAllowedCorsOrigin(origin, config)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      maxAge: 600,
    })
  );

  const limiters = createRateLimiters(rateLimitOverrides);
  app.use('/api/analyze-image', limiters.analyzeImageLimiter);
  app.use('/api/analyze', limiters.analyzeLimiter);
  app.use('/api/translate', limiters.translateLimiter);
  app.use('/api/tts', limiters.ttsLimiter);
  app.use('/api/vpa-reputation/report', limiters.vpaReportLimiter);
}
