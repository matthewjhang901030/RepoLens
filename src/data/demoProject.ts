export interface SeedFileInput {
  filePath: string;
  content: string;
}

export const DEMO_PROJECT_FILES: SeedFileInput[] = [
  {
    filePath: 'config/service.json',
    content: `{
  "serviceName": "northstar-gateway",
  "version": "1.4.2",
  "environment": "production",
  "server": {
    "host": "0.0.0.0",
    "port": 8080,
    "requestTimeoutMs": 15000
  },
  "auth": {
    "issuer": "https://auth.northstar.internal",
    "audience": "northstar-api",
    "tokenAlgorithm": "HS256",
    "accessTokenTtlSeconds": 900,
    "refreshTokenTtlSeconds": 604800,
    "clockSkewSeconds": 30,
    "roles": ["viewer", "editor", "admin"]
  },
  "rateLimit": {
    "windowMs": 60000,
    "maxRequestsPerWindow": 120,
    "burstAllowance": 20,
    "bypassRoles": ["admin"]
  },
  "cors": {
    "allowedOrigins": [
      "https://app.northstar.internal",
      "https://console.northstar.internal"
    ],
    "allowCredentials": true
  }
}
`,
  },
  {
    filePath: 'src/auth.js',
    content: `import serviceConfig from '../config/service.json';

const ROLE_HIERARCHY = {
  viewer: 1,
  editor: 2,
  admin: 3,
};

const revokedTokenIds = new Set();

/**
 * Decodes a Base64URL-encoded JWT segment into a JSON object.
 */
function decodeBase64UrlSegment(segment) {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const raw = atob(padded);
  return JSON.parse(raw);
}

/**
 * Computes a deterministic HMAC-SHA256 signature using Web Crypto Subtle API.
 */
export async function computeHmacSignature(payloadInput, signingSecret) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(signingSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signatureBuffer = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadInput));
  const bytes = new Uint8Array(signatureBuffer);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\\+/g, '-')
    .replace(/\\//g, '_')
    .replace(/=+$/, '');
}

/**
 * Verifies a Bearer JWT token against issuer, audience, expiration, and revocation list.
 */
export async function verifyAccessToken(authHeader, signingSecret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new AuthError('MISSING_TOKEN', 'Authorization header must include a Bearer token.', 401);
  }

  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new AuthError('MALFORMED_TOKEN', 'JWT must contain header, payload, and signature segments.', 401);
  }

  const [encodedHeader, encodedPayload, providedSignature] = parts;
  const header = decodeBase64UrlSegment(encodedHeader);
  const claims = decodeBase64UrlSegment(encodedPayload);

  if (header.alg !== serviceConfig.auth.tokenAlgorithm) {
    throw new AuthError('INVALID_ALGORITHM', \`Unsupported token algorithm: \${header.alg}\`, 401);
  }

  const expectedSignature = await computeHmacSignature(\`\${encodedHeader}.\${encodedPayload}\`, signingSecret);
  if (expectedSignature !== providedSignature) {
    throw new AuthError('INVALID_SIGNATURE', 'JWT cryptographic signature verification failed.', 401);
  }

  const skew = serviceConfig.auth.clockSkewSeconds;
  if (typeof claims.exp !== 'number' || claims.exp + skew < nowSeconds) {
    throw new AuthError('TOKEN_EXPIRED', 'Access token has expired.', 401);
  }

  if (claims.iss !== serviceConfig.auth.issuer || claims.aud !== serviceConfig.auth.audience) {
    throw new AuthError('INVALID_CLAIMS', 'Token issuer or audience mismatch.', 403);
  }

  if (claims.jti && revokedTokenIds.has(claims.jti)) {
    throw new AuthError('TOKEN_REVOKED', 'Token has been explicitly revoked.', 401);
  }

  return {
    subject: claims.sub,
    role: claims.role || 'viewer',
    tokenId: claims.jti,
    expiresAt: claims.exp,
  };
}

/**
 * Enforces minimum role authorization using ROLE_HIERARCHY.
 */
export function requireRole(principal, minimumRole) {
  const currentRank = ROLE_HIERARCHY[principal?.role] ?? 0;
  const requiredRank = ROLE_HIERARCHY[minimumRole] ?? Infinity;

  if (currentRank < requiredRank) {
    throw new AuthError(
      'INSUFFICIENT_ROLE',
      \`Role '\${principal?.role || 'none'}' cannot access '\${minimumRole}' resources.\`,
      403
    );
  }

  return true;
}

/**
 * Adds a token JTI to the in-memory revocation set for immediate session invalidation.
 */
export function revokeToken(tokenId) {
  if (!tokenId) return false;
  revokedTokenIds.add(tokenId);
  return true;
}

export class AuthError extends Error {
  constructor(code, message, statusCode = 401) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
    this.statusCode = statusCode;
  }
}
`,
  },
  {
    filePath: 'src/router.js',
    content: `import serviceConfig from '../config/service.json';
import { verifyAccessToken, requireRole, revokeToken, AuthError } from './auth.js';

const rateBuckets = new Map();

/**
 * Sliding-window in-memory rate limiter keyed by client IP or authenticated subject.
 */
export function checkRateLimit(clientKey, role = 'viewer', nowMs = Date.now()) {
  if (serviceConfig.rateLimit.bypassRoles.includes(role)) {
    return { allowed: true, remaining: Infinity, resetAt: nowMs };
  }

  const windowMs = serviceConfig.rateLimit.windowMs;
  const limit = serviceConfig.rateLimit.maxRequestsPerWindow;
  const bucket = rateBuckets.get(clientKey) || { timestamps: [] };

  const cutoff = nowMs - windowMs;
  bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

  if (bucket.timestamps.length >= limit) {
    const oldest = bucket.timestamps[0];
    return {
      allowed: false,
      remaining: 0,
      resetAt: oldest + windowMs,
    };
  }

  bucket.timestamps.push(nowMs);
  rateBuckets.set(clientKey, bucket);

  return {
    allowed: true,
    remaining: Math.max(0, limit - bucket.timestamps.length),
    resetAt: nowMs + windowMs,
  };
}

/**
 * Formats a standardized JSON API envelope with CORS headers from service.json.
 */
function buildJsonResponse(status, payload, origin) {
  const headers = {
    'content-type': 'application/json',
    'x-service-name': serviceConfig.serviceName,
  };

  if (origin && serviceConfig.cors.allowedOrigins.includes(origin)) {
    headers['access-control-allow-origin'] = origin;
    if (serviceConfig.cors.allowCredentials) {
      headers['access-control-allow-credentials'] = 'true';
    }
  }

  return { status, headers, body: JSON.stringify(payload) };
}

/**
 * Central HTTP request dispatcher enforcing authentication, RBAC, and rate limiting.
 */
export async function handleApiRequest(request, signingSecret) {
  const { method, path, headers = {}, clientIp = '127.0.0.1', body = null } = request;
  const origin = headers.origin;

  // Public health probe endpoint bypasses JWT auth
  if (method === 'GET' && path === '/health') {
    return buildJsonResponse(200, {
      status: 'ok',
      service: serviceConfig.serviceName,
      version: serviceConfig.version,
    }, origin);
  }

  try {
    const principal = await verifyAccessToken(headers.authorization, signingSecret);
    const rateStatus = checkRateLimit(principal.subject || clientIp, principal.role);

    if (!rateStatus.allowed) {
      return buildJsonResponse(429, {
        error: 'RATE_LIMIT_EXCEEDED',
        retryAfterMs: Math.max(0, rateStatus.resetAt - Date.now()),
      }, origin);
    }

    if (method === 'GET' && path === '/api/v1/profile') {
      requireRole(principal, 'viewer');
      return buildJsonResponse(200, {
        subject: principal.subject,
        role: principal.role,
        rateLimitRemaining: rateStatus.remaining,
      }, origin);
    }

    if (method === 'POST' && path === '/api/v1/deployments') {
      requireRole(principal, 'editor');
      return buildJsonResponse(202, {
        queued: true,
        requestedBy: principal.subject,
        target: body?.target || 'staging',
      }, origin);
    }

    if (method === 'POST' && path === '/api/v1/tokens/revoke') {
      requireRole(principal, 'admin');
      const revoked = revokeToken(body?.tokenId || principal.tokenId);
      return buildJsonResponse(200, { revoked }, origin);
    }

    return buildJsonResponse(404, { error: 'ROUTE_NOT_FOUND', path }, origin);
  } catch (err) {
    if (err instanceof AuthError) {
      return buildJsonResponse(err.statusCode, { error: err.code, message: err.message }, origin);
    }
    return buildJsonResponse(500, { error: 'INTERNAL_SERVER_ERROR' }, origin);
  }
}
`,
  },
];
