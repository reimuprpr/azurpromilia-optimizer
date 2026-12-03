import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import type { RawCatalogFile, RawHeroLoadout, RawPetAttributeModel } from './types-raw.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT_DIR = resolve(__dirname, '..');
const CACHE_DIR = resolve(ROOT_DIR, 'data', 'raw-cache');

const BASE_ORIGIN = 'https://promilia.wiki';
const CONTENT_PREFIX = '/content/v2/';
const USER_AGENT = 'PromiliaDamageCalculator-DataSync/0.1 (CC-BY-NC-4.0)';
const CONCURRENCY = 6;
const REQUEST_DELAY_MS = 40;
const MAX_RETRIES = 3;

interface RobotsRules {
  disallow: string[];
  allow: string[];
}

function parseRobotsTxt(content: string): RobotsRules {
  const disallow: string[] = [];
  const allow: string[] = [];
  let inGlobalSection = false;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (key === 'user-agent') {
      inGlobalSection = value === '*';
    } else if (inGlobalSection && key === 'disallow' && value) {
      disallow.push(value);
    } else if (inGlobalSection && key === 'allow' && value) {
      allow.push(value);
    }
  }

  return { disallow, allow };
}

function isAllowedByRobots(pathname: string, rules: RobotsRules): boolean {
  let matchedAllow = '';
  for (const pattern of rules.allow) {
    if (pathname.startsWith(pattern) && pattern.length > matchedAllow.length) {
      matchedAllow = pattern;
    }
  }
  let matchedDisallow = '';
  for (const pattern of rules.disallow) {
    if (pathname.startsWith(pattern) && pattern.length > matchedDisallow.length) {
      matchedDisallow = pattern;
    }
  }
  if (!matchedDisallow) return true;
  return matchedAllow.length >= matchedDisallow.length;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function isValidCachedGzipJson(filePath: string): boolean {
  if (!existsSync(filePath)) return false;
  try {
    const buf = readFileSync(filePath);
    if (buf.length === 0) return false;
    JSON.parse(gunzipSync(buf).toString('utf8'));
    return true;
  } catch {
    return false;
  }
}

async function fetchBufferWithRetry(url: string): Promise<Buffer> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/gzip, application/octet-stream, application/json, */*',
        },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText} for ${url}`);
      }
      const arrayBuf = await res.arrayBuffer();
      return Buffer.from(arrayBuf);
    } catch (err) {
      lastError = err;
      if (attempt < MAX_RETRIES) {
        await sleep(300 * Math.pow(2, attempt - 1));
      }
    }
  }
  throw lastError;
}

async function syncGzipJsonFile<T>(
  relPath: string,
  robots: RobotsRules,
  force: boolean,
): Promise<{ data: T; status: 'cached' | 'downloaded' }> {
  const urlPath = `${CONTENT_PREFIX}${relPath}`;
  if (!isAllowedByRobots(urlPath, robots)) {
    throw new Error(`Path disallowed by robots.txt: ${urlPath}`);
  }

  const destPath = resolve(CACHE_DIR, relPath);
  if (!force && isValidCachedGzipJson(destPath)) {
    const buf = readFileSync(destPath);
    const data = JSON.parse(gunzipSync(buf).toString('utf8')) as T;
    return { data, status: 'cached' };
  }

  const buf = await fetchBufferWithRetry(`${BASE_ORIGIN}${urlPath}`);
  // Verify gzip and JSON structure before caching
  const parsed = JSON.parse(gunzipSync(buf).toString('utf8')) as T;

  mkdirSync(dirname(destPath), { recursive: true });
  const tmpPath = `${destPath}.tmp`;
  writeFileSync(tmpPath, buf);
  renameSync(tmpPath, destPath);
  await sleep(REQUEST_DELAY_MS);
  return { data: parsed, status: 'downloaded' };
}

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const runners = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(runners);
  return results;
}

async function main(): Promise<void> {
  const force = process.argv.includes('--force');
  mkdirSync(CACHE_DIR, { recursive: true });

  console.log('[sync-wiki] Checking robots.txt...');
  const robotsRes = await fetch(`${BASE_ORIGIN}/robots.txt`, {
    headers: { 'User-Agent': USER_AGENT },
  });
  if (!robotsRes.ok) {
    throw new Error(`Failed to fetch robots.txt: HTTP ${robotsRes.status}`);
  }
  const robotsText = await robotsRes.text();
  const robots = parseRobotsTxt(robotsText);
  if (!isAllowedByRobots(CONTENT_PREFIX, robots)) {
    throw new Error(`Content prefix ${CONTENT_PREFIX} is disallowed by robots.txt`);
  }

  let downloaded = 0;
  let cached = 0;
  const track = (status: 'cached' | 'downloaded') => {
    if (status === 'downloaded') downloaded++;
    else cached++;
  };

  console.log('[sync-wiki] Syncing core models & catalogs...');
  const [heroLoadoutRes, petModelRes, heroCatRes, equipCatRes, soulCatRes, petCatRes, enemyCatRes, foodCatRes] =
    await Promise.all([
      syncGzipJsonFile<RawHeroLoadout>('hero-loadout.json.gz', robots, force),
      syncGzipJsonFile<RawPetAttributeModel>('pet-attribute-model.json.gz', robots, force),
      syncGzipJsonFile<RawCatalogFile>('catalogs/hero.json.gz', robots, force),
      syncGzipJsonFile<RawCatalogFile>('catalogs/equipment.json.gz', robots, force),
      syncGzipJsonFile<RawCatalogFile>('catalogs/soulessence.json.gz', robots, force),
      syncGzipJsonFile<RawCatalogFile>('catalogs/pet.json.gz', robots, force),
      syncGzipJsonFile<RawCatalogFile>('catalogs/enemy.json.gz', robots, force),
      syncGzipJsonFile<RawCatalogFile>('catalogs/food.json.gz', robots, force),
    ]);

  [heroLoadoutRes, petModelRes, heroCatRes, equipCatRes, soulCatRes, petCatRes, enemyCatRes, foodCatRes].forEach(
    (r) => track(r.status),
  );

  const detailPaths: string[] = [
    ...heroCatRes.data.items.map((i) => `details/hero/${i.id}.json.gz`),
    ...petCatRes.data.items.map((i) => `details/pet/${i.id}.json.gz`),
    ...enemyCatRes.data.items.map((i) => `details/enemy/${i.id}.json.gz`),
  ];

  console.log(
    `[sync-wiki] Syncing ${detailPaths.length} detail files (heroes=${heroCatRes.data.items.length}, pets=${petCatRes.data.items.length}, enemies=${enemyCatRes.data.items.length}) with concurrency=${CONCURRENCY}...`,
  );

  let completed = 0;
  await runPool(detailPaths, CONCURRENCY, async (relPath) => {
    const res = await syncGzipJsonFile<unknown>(relPath, robots, force);
    track(res.status);
    completed++;
    if (completed % 100 === 0 || completed === detailPaths.length) {
      console.log(`[sync-wiki] Progress: ${completed}/${detailPaths.length}`);
    }
  });

  const manifest = {
    syncedAt: new Date().toISOString(),
    sourceOrigin: BASE_ORIGIN,
    license: 'CC BY-NC 4.0',
    sourcePackageVersion: heroLoadoutRes.data.sourcePackageVersion,
    petModelPackageVersion: petModelRes.data.sourcePackageVersion,
    counts: {
      heroes: heroCatRes.data.items.length,
      equipment: equipCatRes.data.items.length,
      souls: soulCatRes.data.items.length,
      pets: petCatRes.data.items.length,
      enemies: enemyCatRes.data.items.length,
      foods: foodCatRes.data.items.length,
    },
    files: {
      downloaded,
      cached,
      total: downloaded + cached,
    },
  };

  writeFileSync(resolve(CACHE_DIR, 'sync-manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  console.log('[sync-wiki] Done:', JSON.stringify(manifest));
}

main().catch((err) => {
  console.error('[sync-wiki] Failed:', err);
  process.exit(1);
});
