import serverless from 'serverless-http';
import { createApiApp } from '../../server.ts';

interface NetlifyEventLike {
  path?: string;
  rawUrl?: string;
  rawQuery?: string;
  body?: string | Buffer | null;
  isBase64Encoded?: boolean;
  headers?: Record<string, string | undefined>;
}

interface RequestWithRawBody {
  url?: string;
  originalUrl?: string;
  rawBody?: Buffer;
}

const FN_PREFIX = '/.netlify/functions/api';

function normalizeApiPath(rawPath: string | undefined, rawQuery: string | undefined): string {
  const pathWithQuery = String(rawPath || '/api');
  const qIndex = pathWithQuery.indexOf('?');
  const pathOnly = qIndex >= 0 ? pathWithQuery.slice(0, qIndex) : pathWithQuery;
  const inlineQuery = qIndex >= 0 ? pathWithQuery.slice(qIndex + 1) : '';
  const finalQuery = inlineQuery || rawQuery || '';

  let normalizedPath = pathOnly;
  if (normalizedPath === FN_PREFIX || normalizedPath === `${FN_PREFIX}/`) {
    normalizedPath = '/api';
  } else if (normalizedPath.startsWith(`${FN_PREFIX}/`)) {
    normalizedPath = `/api${normalizedPath.slice(FN_PREFIX.length)}`;
  } else if (!normalizedPath.startsWith('/api')) {
    normalizedPath = normalizedPath.startsWith('/') ? `/api${normalizedPath}` : `/api/${normalizedPath}`;
  }

  return finalQuery ? `${normalizedPath}?${finalQuery}` : normalizedPath;
}

// Reuse the Express app and serverless wrapper across warm invocations.
const app = createApiApp();

const serverlessHandler = serverless(app, {
  binary: ['application/zip', 'application/octet-stream', 'application/pdf'],
  request(req: RequestWithRawBody, event: NetlifyEventLike) {
    // Preserve exact unparsed bytes so Plaid (ES256 request_body_sha256), Stripe, and Whop
    // webhook signature verification match byte-for-byte in serverless runtimes.
    if (event.body != null) {
      req.rawBody = Buffer.isBuffer(event.body)
        ? event.body
        : Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8');
    } else {
      req.rawBody = Buffer.alloc(0);
    }

    const normalizedUrl = normalizeApiPath(req.url || event.path, event.rawQuery);
    req.url = normalizedUrl;
    req.originalUrl = normalizedUrl;
  },
});

export const handler = async (event: NetlifyEventLike, context: Record<string, unknown>) => {
  if (context && typeof context === 'object') {
    context.callbackWaitsForEmptyEventLoop = false;
  }
  return serverlessHandler(event, context);
};
