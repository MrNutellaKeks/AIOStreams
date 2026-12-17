import { beforeEach, describe, expect, it, vi } from 'vitest';

const lib = vi.hoisted(() => ({
  addUsenetNzb: vi.fn(async () => ({})),
  exportUsenetLibraryNzb: vi.fn(async (): Promise<any> => undefined),
  fetchNzb: vi.fn(async () => Buffer.from('<nzb/>')),
  identifyNzb: vi.fn(async () => ({ hash: 'content' })),
}));
const repo = vi.hoisted(() => ({
  get: vi.fn(),
  recordAlias: vi.fn(async () => {}),
  touch: vi.fn(async () => {}),
}));
vi.mock('./library.js', () => lib);
vi.mock('./grab-metrics.js', () => ({ indexerLabelFor: () => 'x' }));
vi.mock('../../db/index.js', () => ({ UsenetLibraryRepository: repo }));
vi.mock('../../debrid/utils.js', () => ({ hashNzbUrl: () => 'urlhash' }));
const usenet = vi.hoisted(() => ({ enabled: true, serveClientNzbs: true }));
vi.mock('../../config/index.js', () => ({
  config: { bootstrap: { baseUrl: 'https://aio.example' }, usenet },
}));
vi.mock('../../utils/index.js', () => ({
  createLogger: () => ({ warn: vi.fn() }),
  encryptString: (d: string) => ({
    success: true,
    data: Buffer.from(d).toString('base64url'),
  }),
  decryptString: (d: string) => ({
    success: true,
    data: Buffer.from(d, 'base64url').toString(),
  }),
}));

import {
  clientNzbUrl,
  decodeClientNzbToken,
  loadClientNzb,
} from './client-nzb.js';

const src = 'https://indexer.example/get?id=1&apikey=k';

describe('client nzb', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usenet.serveClientNzbs = true;
  });
  it('leaves the URL alone when off', () => {
    usenet.serveClientNzbs = false;
    expect(clientNzbUrl(src)).toBe(src);
  });
  it('round-trips the token', () => {
    const token = clientNzbUrl(src, 'n').split('/nzb/')[1].split('/')[0];
    expect(decodeClientNzbToken(token)).toEqual({ url: src, name: 'n' });
  });
  it('grabs once, then records', async () => {
    await Promise.all([
      loadClientNzb({ url: src }),
      loadClientNzb({ url: src }),
    ]);
    await new Promise((r) => setTimeout(r, 10));
    expect(lib.fetchNzb).toHaveBeenCalledTimes(1);
    expect(lib.addUsenetNzb).toHaveBeenCalledTimes(1);
    expect(repo.recordAlias).toHaveBeenCalledWith('urlhash', 'content', src);
  });
  it('serves the kept copy without asking the indexer', async () => {
    lib.exportUsenetLibraryNzb.mockResolvedValueOnce({ xml: Buffer.from('k') });
    expect((await loadClientNzb({ url: src })).toString()).toBe('k');
    expect(lib.fetchNzb).not.toHaveBeenCalled();
  });
  it('still serves when the library add fails', async () => {
    lib.addUsenetNzb.mockRejectedValueOnce(new Error('no providers'));
    expect((await loadClientNzb({ url: src })).toString()).toBe('<nzb/>');
  });
});
