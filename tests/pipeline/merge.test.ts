import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildDatabase } from '../../scripts/pipeline/buildDb';
import { FileCache } from '../../scripts/pipeline/cache';
import { mergeCatalog } from '../../scripts/pipeline/merge';
import {
  fetchVndbMetadata,
  parseWikipediaIntroMetadata,
} from '../../scripts/pipeline/sources/metadata';
import type { FetchLike, RawTrackCandidate } from '../../scripts/pipeline/types';
import { assertGzipBudget, validateTrackDatabase } from '../../src/schema/trackSchema';
import type { TrackOverridesFile } from '../../src/types/track';

describe('mergeCatalog & buildDatabase', () => {
  it('test_applies_overrides_and_preserves_confirmed_unreleased', () => {
    const rawTracks: RawTrackCandidate[] = [
      {
        id: 'ive-kotoko-re-sublimity',
        title: 'Re-sublimity',
        titleNorm: 're-sublimity',
        titleKana: 'りさぶりみてぃ',
        titleRomaji: 're-sublimity',
        aliases: ['神無月の巫女 OP'],
        artists: ['KOTOKO'],
        artistRomaji: ['KOTOKO'],
        composers: ['高瀬一矢'],
        arrangers: ['高瀬一矢'],
        tieUp: {
          title: '神無月の巫女',
          category: 'anime',
          role: 'OP',
          isR18: false,
        },
        albums: [{ title: '硝子の靡風', year: 2005 }],
        versionType: 'original',
        parentId: null,
        availability: {
          spotify: 'available',
          youtubeMusic: 'unverified',
        },
        links: {
          spotify: {
            url: 'https://open.spotify.com/track/AutoResolvedOld000001',
            id: 'AutoResolvedOld000001',
            verified: true,
          },
        },
        source: 'musicbrainz',
      },
      {
        id: 'ive-kotoko-sakuranbo-kiss',
        title: 'さくらんぼキッス 〜爆発だも〜ん〜',
        artists: ['KOTOKO'],
        composers: ['C.G mix'],
        arrangers: ['C.G mix'],
        tieUp: {
          title: 'カラフルキッス 〜12コの胸キュン!〜',
          category: 'pc-game',
          role: 'OP',
          isR18: true,
        },
        albums: [{ title: 'SHORT CIRCUIT', year: 2003 }],
        versionType: 'original',
        availability: {
          spotify: 'available',
          youtubeMusic: 'unverified',
        },
        links: {
          spotify: {
            url: 'https://open.spotify.com/track/StaleWrongAuto0000001',
            id: 'StaleWrongAuto0000001',
            verified: true,
          },
        },
        source: 'musicbrainz',
      },
    ];

    const overridesFile: TrackOverridesFile = {
      version: 1,
      overrides: {
        'ive-kotoko-re-sublimity': {
          aliases: ['リサブリ'],
          availability: {
            spotify: 'available',
            youtubeMusic: 'available',
          },
          links: {
            spotify: {
              url: 'https://open.spotify.com/track/ManualConfirmed000001',
              id: 'ManualConfirmed000001',
              verified: true,
            },
            youtubeMusic: {
              url: 'https://music.youtube.com/watch?v=ManualYT001',
              id: 'ManualYT001',
              verified: true,
            },
          },
        },
        'ive-kotoko-sakuranbo-kiss': {
          aliases: ['さくらんぼキッス'],
          availability: {
            spotify: 'unreleased',
            youtubeMusic: 'unreleased',
          },
        },
      },
      manualTracks: [
        {
          id: 'ive-manual-rare-track',
          title: '幻のインディーズ曲',
          titleNorm: '幻のインディーズ曲',
          titleKana: 'まぼろしのいんでぃーずきょく',
          titleRomaji: 'maboroshi no indies kyoku',
          aliases: ['幻曲'],
          artists: ['MELL'],
          artistRomaji: ['MELL'],
          composers: ['高瀬一矢'],
          arrangers: ['高瀬一矢'],
          tieUp: null,
          albums: [{ title: 'I\'ve Indies Archive', year: 2001 }],
          versionType: 'original',
          parentId: null,
          availability: {
            spotify: 'unreleased',
            youtubeMusic: 'unreleased',
          },
          links: {},
        },
      ],
    };

    const db = mergeCatalog(rawTracks, overridesFile, {
      generatedAt: '2026-12-22T00:00:00.000Z',
    });

    const reSub = db.tracks.find((t) => t.id === 'ive-kotoko-re-sublimity');
    expect(reSub).toBeDefined();
    // 自動解決されたリンクを手動確定リンクが上書きし、別名もマージされること
    expect(reSub?.links.spotify?.id).toBe('ManualConfirmed000001');
    expect(reSub?.links.youtubeMusic?.id).toBe('ManualYT001');
    expect(reSub?.aliases).toEqual(expect.arrayContaining(['神無月の巫女 OP', 'リサブリ']));

    // 確定 unreleased フラグが保持され、古い自動リンクも安全にクリアされること
    const sakuranbo = db.tracks.find((t) => t.id === 'ive-kotoko-sakuranbo-kiss');
    expect(sakuranbo).toBeDefined();
    expect(sakuranbo?.availability).toEqual({
      spotify: 'unreleased',
      youtubeMusic: 'unreleased',
    });
    expect(sakuranbo?.links.spotify).toBeUndefined();
    expect(sakuranbo?.aliases).toContain('さくらんぼキッス');

    // manualTracks が追加されていること
    expect(db.tracks.some((t) => t.id === 'ive-manual-rare-track')).toBe(true);
  });

  it('test_groups_remix_under_original_parentId', () => {
    const rawTracks: RawTrackCandidate[] = [
      {
        id: 'ive-kotoko-re-sublimity',
        title: 'Re-sublimity',
        artists: ['KOTOKO'],
        versionType: 'original',
        source: 'musicbrainz',
      },
      {
        id: 'ive-kotoko-re-sublimity-remix',
        title: 'Re-sublimity -remix-',
        artists: ['KOTOKO'],
        source: 'musicbrainz',
      },
      {
        id: 'ive-kotoko-re-sublimity-acoustic',
        title: 'Re-sublimity (Acoustic Ver.)',
        artists: ['KOTOKO'],
        source: 'musicbrainz',
      },
    ];

    const db = mergeCatalog(rawTracks, undefined, {
      generatedAt: '2026-12-22T00:00:00.000Z',
    });

    const original = db.tracks.find((t) => t.id === 'ive-kotoko-re-sublimity');
    const remix = db.tracks.find((t) => t.id === 'ive-kotoko-re-sublimity-remix');
    const acoustic = db.tracks.find((t) => t.id === 'ive-kotoko-re-sublimity-acoustic');

    expect(original?.versionType).toBe('original');
    expect(original?.parentId).toBeNull();
    expect(remix?.versionType).toBe('remix');
    expect(remix?.parentId).toBe('ive-kotoko-re-sublimity');
    expect(acoustic?.versionType).toBe('acoustic');
    expect(acoustic?.parentId).toBe('ive-kotoko-re-sublimity');

    // 原曲がリミックス等の派生バージョンより先に並ぶこと
    const origIdx = db.tracks.findIndex((t) => t.id === 'ive-kotoko-re-sublimity');
    const remixIdx = db.tracks.findIndex((t) => t.id === 'ive-kotoko-re-sublimity-remix');
    expect(origIdx).toBeLessThan(remixIdx);
  });

  it('test_merges_duplicate_sources_and_preserves_r18_flag', () => {
    const rawTracks: RawTrackCandidate[] = [
      {
        title: '涙の誓い',
        artists: ['KOTOKO'],
        albums: [{ title: 'Disintegration', year: 2002 }],
        source: 'musicbrainz',
      },
      {
        title: '涙の誓い',
        titleKana: 'なみだのちかい',
        aliases: ['とらハ3 OP'],
        artists: ['KOTOKO'],
        tieUp: {
          title: 'とらいあんぐるハート3 〜Sweet Songs Forever〜',
          category: 'pc-game',
          role: 'OP',
          isR18: true,
        },
        source: 'vndb',
      },
    ];

    const db = mergeCatalog(rawTracks, undefined, {
      generatedAt: '2026-12-22T00:00:00.000Z',
    });

    expect(db.tracks).toHaveLength(1);
    expect(db.tracks[0]?.titleKana).toBe('なみだのちかい');
    expect(db.tracks[0]?.tieUp?.isR18).toBe(true);
    expect(db.tracks[0]?.albums).toEqual([{ title: 'Disintegration', year: 2002 }]);
    expect(db.tracks[0]?.aliases).toContain('とらハ3 OP');
  });

  it('test_build_db_seed_only_writes_valid_json_under_gzip_budget', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'ive-song-linker-build-'));
    try {
      const outputPath = join(tempDir, 'tracks.json');
      const result = await buildDatabase({
        mode: 'seed-only',
        outputPath,
      });

      expect(result.trackCount).toBeGreaterThan(0);
      expect(result.gzipBytes).toBeLessThanOrEqual(512_000);

      const writtenJson = readFileSync(outputPath, 'utf8');
      const validated = validateTrackDatabase(JSON.parse(writtenJson));
      expect(validated.tracks).toHaveLength(result.trackCount);
      expect(assertGzipBudget(writtenJson, 512_000).gzipBytes).toBe(result.gzipBytes);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('test_vndb_and_wikipedia_metadata_enrichment_with_file_cache', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'ive-song-linker-cache-'));
    try {
      const cache = new FileCache({ cacheDir: tempDir });
      let fetchCalls = 0;

      const mockFetch: FetchLike = async (url) => {
        fetchCalls += 1;
        const urlStr = String(url);
        if (urlStr.endsWith('/vn')) {
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: 'v1234',
                  title: 'Colorful Kiss',
                  alttitle: 'カラフルキッス 〜12コの胸キュン!〜',
                  released: '2003-03-14',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            results: [{ id: 'r5678', minage: 18, released: '2003-03-14' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      };

      const first = await fetchVndbMetadata('カラフルキッス', {
        cache,
        fetchFn: mockFetch,
      });
      expect(first?.tieUp).toEqual({
        title: 'カラフルキッス 〜12コの胸キュン!〜',
        category: 'pc-game',
        isR18: true,
      });
      expect(first?.sourceIds?.vndb).toBe('v1234');
      expect(fetchCalls).toBe(2);

      // 2回目はキャッシュから返り、ネットワーク呼び出しが増えないこと
      const second = await fetchVndbMetadata('カラフルキッス', {
        cache,
        fetchFn: mockFetch,
      });
      expect(second?.tieUp?.isR18).toBe(true);
      expect(fetchCalls).toBe(2);

      // 日本語 Wikipedia 導入文からかな読み・タイアップ情報を抽出できること
      const wikiMeta = parseWikipediaIntroMetadata(
        '「緋色の空」（ひしょくのそら）は、川田まみの楽曲。テレビアニメ『灼眼のシャナ』のオープニングテーマ。',
        '緋色の空',
      );
      expect(wikiMeta.titleKana).toBe('ひしょくのそら');
      expect(wikiMeta.tieUp).toEqual({
        title: '灼眼のシャナ',
        category: 'anime',
        role: 'OP',
        isR18: false,
      });
      expect(wikiMeta.aliases).toContain('灼眼のシャナ OP');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
