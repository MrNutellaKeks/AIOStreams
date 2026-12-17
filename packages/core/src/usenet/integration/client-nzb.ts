/**
 * Native NNTP players fetch NZBs from this instance instead of the indexer, so
 * every played NZB is kept and lands in the usenet library. Enabled with the
 * `usenet.serveClientNzbs` setting.
 */
import { config as appConfig } from '../../config/index.js';
import { UsenetLibraryRepository } from '../../db/index.js';
import { hashNzbUrl } from '../../debrid/utils.js';
import {
  createLogger,
  decryptString,
  encryptString,
} from '../../utils/index.js';
import { indexerLabelFor } from './grab-metrics.js';
import {
  addUsenetNzb,
  exportUsenetLibraryNzb,
  fetchNzb,
  identifyNzb,
} from './library.js';

const logger = createLogger('usenet/client-nzb');

interface ClientNzbToken {
  url: string;
  name?: string;
}

/** The URL a player gets instead of `url`; `url` unchanged when disabled. */
export function clientNzbUrl(url: string, name?: string): string {
  const base = appConfig.bootstrap.baseUrl;
  const { enabled, serveClientNzbs } = appConfig.usenet;
  if (!enabled || !serveClientNzbs || !base) return url;
  const token = encryptString(JSON.stringify({ url, name }));
  if (!token.success || !token.data) return url;
  return `${base}/api/v1/engine/nzb/${token.data}/release.nzb`;
}

export function decodeClientNzbToken(
  token: string
): ClientNzbToken | undefined {
  const dec = decryptString(token);
  if (!dec.success || !dec.data) return undefined;
  try {
    const parsed = JSON.parse(dec.data);
    return typeof parsed?.url === 'string' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Parallel requests for one NZB share a single indexer grab. */
const inFlight = new Map<string, Promise<Buffer>>();

async function load({ url, name }: ClientNzbToken): Promise<Buffer> {
  const urlHash = hashNzbUrl(url);
  const kept = await exportUsenetLibraryNzb(urlHash).catch(() => undefined);
  if (kept) {
    UsenetLibraryRepository.touch(urlHash).catch(() => {});
    return kept.xml;
  }
  const xml = await fetchNzb(url);
  // Not awaited: the player must not wait for the library.
  void record(url, urlHash, xml, name).catch((err) =>
    logger.warn({ err }, 'served nzb but could not add it to the library')
  );
  return xml;
}

async function record(
  url: string,
  urlHash: string,
  xml: Buffer,
  name?: string
): Promise<void> {
  const { hash } = await identifyNzb(xml, indexerLabelFor(undefined, url));
  // Already there through another indexer: keep its state, only link the URL.
  if (!(await UsenetLibraryRepository.get(hash))) {
    await addUsenetNzb({ xml, name });
  }
  await UsenetLibraryRepository.recordAlias(urlHash, hash, url);
}

export function loadClientNzb(token: ClientNzbToken): Promise<Buffer> {
  let pending = inFlight.get(token.url);
  if (!pending) {
    pending = load(token).finally(() => inFlight.delete(token.url));
    inFlight.set(token.url, pending);
  }
  return pending;
}
