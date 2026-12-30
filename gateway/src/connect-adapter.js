import { EventEmitter } from 'node:events';

const EMPTY_BODY_STATUSES = new Set([101, 204, 205, 304]);

/**
 * Sync Workers `env` string variables into `process.env` so upstream
 * Connect/Vite providers keep reading `process.env.*` unchanged.
 */
export function syncProcessEnv(env) {
  if (!env || typeof env !== 'object') return;
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string') {
      process.env[key] = value;
    }
  }
}

/**
 * Build a Connect-compatible `req` object from a Web Fetch `Request`.
 * Supports BOTH `for await (const chunk of req)` and `req.on('data'/'end')`.
 */
function createConnectRequest(request, mountedUrl, bodyBuffer) {
  const req = new EventEmitter();
  req.method = request.method;
  req.url = mountedUrl;

  const headers = {};
  for (const [k, v] of request.headers.entries()) {
    headers[k.toLowerCase()] = v;
  }
  req.headers = headers;

  const ip =
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    '127.0.0.1';
  req.socket = { remoteAddress: ip };
  req.connection = req.socket;

  let emitted = false;
  const emitBodySoon = () => {
    if (emitted) return;
    emitted = true;
    queueMicrotask(() => {
      if (bodyBuffer && bodyBuffer.byteLength > 0) {
        req.emit('data', bodyBuffer);
      }
      req.emit('end');
    });
  };

  const origOn = req.on.bind(req);
  req.on = (event, listener) => {
    origOn(event, listener);
    if (event === 'data' || event === 'end') emitBodySoon();
    return req;
  };
  req.addListener = req.on;

  req[Symbol.asyncIterator] = async function* () {
    if (bodyBuffer && bodyBuffer.byteLength > 0) {
      yield bodyBuffer;
    }
  };

  return req;
}

/**
 * Build a Connect-compatible `res` object that resolves into a Web `Response`.
 * Supports `writeHead`, `setHeader`, `write`, `end`, and `stream.pipe(res)`.
 */
function createConnectResponse() {
  let resolveResponse;
  const promise = new Promise((resolve) => {
    resolveResponse = resolve;
  });

  const res = new EventEmitter();
  const headers = new Headers();
  const chunks = [];
  let finished = false;

  res.statusCode = 200;
  res.statusMessage = '';
  res.headersSent = false;
  res.writableEnded = false;
  res.writable = true;

  res.setHeader = (name, value) => {
    if (value === undefined) return;
    if (Array.isArray(value)) {
      headers.delete(name);
      for (const v of value) headers.append(name, String(v));
    } else {
      headers.set(name, String(value));
    }
  };

  res.getHeader = (name) => headers.get(name) ?? undefined;
  res.hasHeader = (name) => headers.has(name);
  res.removeHeader = (name) => headers.delete(name);

  res.writeHead = (statusCode, reasonOrHeaders, maybeHeaders) => {
    res.statusCode = statusCode;
    const hdrs =
      typeof reasonOrHeaders === 'object' && reasonOrHeaders !== null
        ? reasonOrHeaders
        : maybeHeaders;
    if (hdrs && typeof hdrs === 'object') {
      for (const [k, v] of Object.entries(hdrs)) {
        res.setHeader(k, v);
      }
    }
    res.headersSent = true;
    return res;
  };

  const pushChunk = (chunk, encoding) => {
    if (chunk === undefined || chunk === null) return;
    if (typeof chunk === 'string') {
      chunks.push(Buffer.from(chunk, encoding || 'utf8'));
    } else if (Buffer.isBuffer(chunk)) {
      chunks.push(chunk);
    } else if (chunk instanceof Uint8Array) {
      chunks.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    } else {
      chunks.push(Buffer.from(String(chunk), 'utf8'));
    }
  };

  res.write = (chunk, encoding, cb) => {
    if (finished) return false;
    res.headersSent = true;
    if (typeof encoding === 'function') {
      cb = encoding;
      encoding = undefined;
    }
    pushChunk(chunk, encoding);
    if (typeof cb === 'function') cb();
    return true;
  };

  res.end = (chunk, encoding, cb) => {
    if (finished) return res;
    finished = true;
    res.headersSent = true;
    res.writableEnded = true;
    res.writable = false;
    if (typeof chunk === 'function') {
      cb = chunk;
      chunk = undefined;
    } else if (typeof encoding === 'function') {
      cb = encoding;
      encoding = undefined;
    }
    pushChunk(chunk, encoding);
    if (typeof cb === 'function') cb();

    const status = Number(res.statusCode) || 200;
    const body = EMPTY_BODY_STATUSES.has(status)
      ? null
      : chunks.length === 0
        ? null
        : chunks.length === 1
          ? chunks[0]
          : Buffer.concat(chunks);

    res.emit('finish');
    res.emit('close');
    resolveResponse(new Response(body, { status, headers }));
    return res;
  };

  res.destroy = () => {
    if (!finished) {
      res.end();
    }
  };

  return { res, promise };
}

/**
 * Run a Connect middleware `(req, res, next)` against a Web Fetch `Request`.
 * Returns `null` if the middleware called `next()` without ending the response.
 */
export async function invokeConnectMiddleware(
  handler,
  request,
  mountPrefix,
  env,
) {
  syncProcessEnv(env);

  const url = new URL(request.url);
  let subPath = url.pathname.slice(mountPrefix.length);
  if (!subPath) subPath = '/';
  else if (!subPath.startsWith('/')) subPath = `/${subPath}`;
  const mountedUrl = `${subPath}${url.search}`;

  const bodyBuffer =
    request.method === 'GET' || request.method === 'HEAD'
      ? null
      : Buffer.from(await request.arrayBuffer());

  const req = createConnectRequest(request, mountedUrl, bodyBuffer);
  const { res, promise } = createConnectResponse();

  let calledNext = false;
  const next = () => {
    calledNext = true;
  };

  const maybePromise = handler(req, res, next);
  if (maybePromise && typeof maybePromise.then === 'function') {
    await maybePromise;
  }

  if (calledNext && !res.writableEnded) {
    return null;
  }

  return await promise;
}
