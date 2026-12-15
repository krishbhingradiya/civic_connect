import mongoose from 'mongoose';
import dns from 'dns';
import https from 'https';
import { env } from './env';

const SRV_RETRY_ERROR_CODES = new Set([
  'EBADRESP',
  'ECONNREFUSED',
  'ENOTFOUND',
  'ETIMEOUT',
  'ESERVFAIL',
  'TIMEOUT',
]);

let hasConnectedOnce = false;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err: any = new Error(`${label} timed out after ${ms}ms`);
      err.code = 'ETIMEOUT';
      reject(err);
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function isSrvDnsFailure(err: any): boolean {
  const msg = String(err?.message || '');
  return (
    err?.syscall === 'querySrv' ||
    err?.syscall === 'queryTxt' ||
    msg.includes('querySrv') ||
    msg.includes('queryTxt') ||
    SRV_RETRY_ERROR_CODES.has(String(err?.code || ''))
  );
}

async function resolveSrvAndTxtViaResolver(
  srvHost: string,
  servers?: string[]
): Promise<dns.SrvRecord[]> {
  const resolver = new dns.promises.Resolver({ timeout: 2500, tries: 1 });
  if (servers && servers.length > 0) {
    resolver.setServers(servers);
  }
  const srvRecords = await withTimeout(
    resolver.resolveSrv(`_mongodb._tcp.${srvHost}`),
    3000,
    'DNS SRV lookup'
  );
  if (!srvRecords || srvRecords.length === 0) {
    const err: any = new Error(`No SRV records returned for ${srvHost}`);
    err.code = 'ENOTFOUND';
    throw err;
  }
  try {
    await withTimeout(resolver.resolveTxt(srvHost), 3000, 'DNS TXT lookup');
  } catch (txtErr: any) {
    if (txtErr?.code !== 'ENODATA' && txtErr?.code !== 'ENOTFOUND') {
      throw txtErr;
    }
  }
  return srvRecords;
}

function fetchJsonViaHttps(url: string, timeoutMs = 4000): Promise<any> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        timeout: timeoutMs,
        headers: { Accept: 'application/dns-json' },
      },
      (res) => {
        if ((res.statusCode || 500) >= 400) {
          res.resume();
          reject(new Error(`DoH HTTP ${res.statusCode}`));
          return;
        }
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch (parseErr) {
            reject(parseErr);
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`DoH request timed out after ${timeoutMs}ms`)));
  });
}

async function queryDohRecord(name: string, type: 'SRV' | 'TXT'): Promise<string[]> {
  const endpoints = [
    `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`,
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`,
  ];

  let lastErr: unknown;
  for (const endpoint of endpoints) {
    try {
      const json = await fetchJsonViaHttps(endpoint, 4000);
      const answers = Array.isArray(json?.Answer) ? json.Answer : [];
      const records = answers
        .map((a: any) => String(a?.data || '').trim())
        .filter(Boolean);
      if (records.length > 0) {
        return records;
      }
    } catch (err) {
      lastErr = err;
    }
  }
  if (type === 'TXT') {
    return [];
  }
  throw lastErr instanceof Error ? lastErr : new Error(`DoH ${type} lookup failed for ${name}`);
}

async function resolveSrvUriViaDoh(srvUri: string): Promise<string> {
  const parsed = new URL(srvUri);
  const srvHost = parsed.hostname;
  const [srvRaw, txtRaw] = await Promise.all([
    queryDohRecord(`_mongodb._tcp.${srvHost}`, 'SRV'),
    queryDohRecord(srvHost, 'TXT'),
  ]);

  const targets = srvRaw
    .map((entry) => {
      const match = entry.match(/^\d+\s+\d+\s+(\d+)\s+([^\s]+?)\.?$/);
      return match ? `${match[2]}:${match[1]}` : '';
    })
    .filter(Boolean);

  if (targets.length === 0) {
    throw new Error(`DoH returned no valid SRV shard hosts for ${srvHost}`);
  }

  const mergedParams = new URLSearchParams();
  for (const txtEntry of txtRaw) {
    const cleaned = txtEntry.replace(/^"|"$/g, '').replace(/"\s*"/g, '');
    const txtParams = new URLSearchParams(cleaned);
    txtParams.forEach((value, key) => {
      mergedParams.set(key, value);
    });
  }

  if (!parsed.searchParams.has('tls') && !parsed.searchParams.has('ssl')) {
    mergedParams.set('tls', 'true');
  }
  parsed.searchParams.forEach((value, key) => {
    mergedParams.set(key, value);
  });

  const auth = parsed.username
    ? parsed.password
      ? `${parsed.username}:${parsed.password}@`
      : `${parsed.username}@`
    : '';
  const dbPath = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '/';
  return `mongodb://${auth}${targets.join(',')}${dbPath}?${mergedParams.toString()}`;
}

async function prepareConnectionUri(rawUri: string): Promise<string> {
  if (!rawUri.startsWith('mongodb+srv://')) {
    return rawUri;
  }

  const srvHost = new URL(rawUri).hostname;

  try {
    await resolveSrvAndTxtViaResolver(srvHost);
    return rawUri;
  } catch (localErr: any) {
    if (!isSrvDnsFailure(localErr)) {
      throw localErr;
    }
    console.warn(
      `⚠️ MongoDB SRV DNS lookup failed (${localErr?.code || localErr?.message}); switching to public DNS resolvers (8.8.8.8, 1.1.1.1)...`
    );
  }

  try {
    await resolveSrvAndTxtViaResolver(srvHost, ['8.8.8.8', '1.1.1.1']);
    dns.setServers(['8.8.8.8', '1.1.1.1']);
    return rawUri;
  } catch (udpErr: any) {
    console.warn(
      `⚠️ Public UDP DNS SRV lookup failed (${udpErr?.code || udpErr?.message}); resolving seed list via DNS-over-HTTPS...`
    );
  }

  return resolveSrvUriViaDoh(rawUri);
}

export async function connectDatabase(): Promise<typeof mongoose> {
  try {
    mongoose.set('strictQuery', true);

    // Prefer IPv4 when dual-stack resolves both A and AAAA records
    try {
      if (dns.setDefaultResultOrder) {
        dns.setDefaultResultOrder('ipv4first');
      }
    } catch (_dnsErr) {
      // Ignore if environment restricts
    }

    const connectOptions = {
      autoIndex: env.NODE_ENV !== 'production',
      maxPoolSize: 50,
      minPoolSize: 5,
      serverSelectionTimeoutMS: 10000,
      socketTimeoutMS: 45000,
    };

    const effectiveUri = await prepareConnectionUri(env.MONGODB_URI);
    const conn = await mongoose.connect(effectiveUri, connectOptions);
    hasConnectedOnce = true;

    console.log(`✅ MongoDB Connected successfully: ${conn.connection.host}/${conn.connection.name}`);
    return conn;
  } catch (error: any) {
    console.error('❌ MongoDB Connection Error:', error.message);
    throw error;
  }
}

/**
 * Lightweight ping check for /ready probe
 */
export async function pingDatabase(): Promise<{ ok: boolean; latencyMs: number }> {
  const start = Date.now();
  if (mongoose.connection.readyState !== 1) {
    return { ok: false, latencyMs: 0 };
  }
  try {
    await mongoose.connection.db?.admin().ping();
    return { ok: true, latencyMs: Date.now() - start };
  } catch {
    return { ok: false, latencyMs: Date.now() - start };
  }
}

mongoose.connection.on('connected', () => {
  hasConnectedOnce = true;
});

mongoose.connection.on('disconnected', () => {
  if (hasConnectedOnce && mongoose.connection.readyState !== 0) {
    console.warn('⚠️ MongoDB Disconnected. Attempting auto-reconnect...');
  }
});

mongoose.connection.on('error', (err) => {
  console.error('❌ MongoDB Runtime Error:', err);
});
