import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertGzipBudget, validateTrackDatabase } from '../../src/schema/trackSchema';
import type { TrackDatabase, TrackRecord } from '../../src/types/track';

/** テスト用の有効な最小楽曲データベースを生成するヘルパー */
function createValidDatabase(overrides?: Partial<TrackRecord>): TrackDatabase {
  const baseTrack: TrackRecord = {
    id: 'ive-kotoko-sample',
    title: 'Sample Song',
    titleNorm: 'sample song',
    titleKana: 'さんぷるそんぐ',
    titleRomaji: 'sample song',
    aliases: ['サンプル'],
    artists: ['KOTOKO'],
    artistRomaji: ['KOTOKO'],
    composers: ['高瀬一矢'],
    arrangers: ['高瀬一矢'],
    tieUp: {
      title: 'テストPCゲーム作品',
      category: 'pc-game',
      role: 'OP',
      isR18: true,
    },
    albums: [{ title: 'テスト収録アルバム', year: 2005 }],
    versionType: 'original',
    parentId: null,
    availability: {
      spotify: 'available',
      youtubeMusic: 'unreleased',
    },
    links: {
      spotify: {
        url: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
        id: '4cOdK2wGLETKBW3PvgPWqT',
        verified: true,
      },
    },
    ...overrides,
  };

  return {
    version: 1,
    generatedAt: '2026-12-22T00:00:00.000Z',
    tracks: [baseTrack],
  };
}

describe('trackSchema', () => {
  it('test_validates_complete_track_database', () => {
    const db = createValidDatabase();
    const parsed = validateTrackDatabase(db);

    expect(parsed.version).toBe(1);
    expect(parsed.tracks).toHaveLength(1);
    expect(parsed.tracks[0]?.availability).toEqual({
      spotify: 'available',
      youtubeMusic: 'unreleased',
    });
    expect(parsed.tracks[0]?.tieUp?.isR18).toBe(true);
    expect(parsed.tracks[0]?.versionType).toBe('original');
  });

  it('test_validates_both_streaming_platforms_and_null_tieup', () => {
    const db = createValidDatabase({
      tieUp: null,
      availability: {
        spotify: 'available',
        youtubeMusic: 'available',
      },
      links: {
        spotify: {
          url: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
          id: '4cOdK2wGLETKBW3PvgPWqT',
          verified: true,
        },
        youtubeMusic: {
          url: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
          id: 'dQw4w9WgXcQ',
          verified: true,
        },
      },
    });

    const parsed = validateTrackDatabase(db);
    expect(parsed.tracks[0]?.tieUp).toBeNull();
    expect(parsed.tracks[0]?.links.youtubeMusic?.verified).toBe(true);
  });

  it('test_rejects_available_platform_without_verified_url', () => {
    // Spotify が available なのに links.spotify が未設定
    const missingSpotifyLink = createValidDatabase({
      availability: { spotify: 'available', youtubeMusic: 'unreleased' },
      links: {},
    });
    expect(() => validateTrackDatabase(missingSpotifyLink)).toThrow();

    // Spotify URL が不正（別ドメイン）
    const invalidSpotifyUrl = createValidDatabase({
      availability: { spotify: 'available', youtubeMusic: 'unreleased' },
      links: {
        spotify: {
          url: 'https://example.com/track/12345',
          id: '12345',
          verified: true,
        },
      },
    });
    expect(() => validateTrackDatabase(invalidSpotifyUrl)).toThrow();

    // Spotify の verified が false
    const unverifiedSpotifyLink = createValidDatabase({
      availability: { spotify: 'available', youtubeMusic: 'unreleased' },
      links: {
        spotify: {
          url: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
          id: '4cOdK2wGLETKBW3PvgPWqT',
          verified: false,
        },
      },
    });
    expect(() => validateTrackDatabase(unverifiedSpotifyLink)).toThrow();

    // YouTube Music が available なのに links.youtubeMusic が未設定
    const missingYtMusicLink = createValidDatabase({
      availability: { spotify: 'unreleased', youtubeMusic: 'available' },
      links: {},
    });
    expect(() => validateTrackDatabase(missingYtMusicLink)).toThrow();

    // YouTube Music URL が不正（通常の youtube.com や v パラメータ欠如）
    const invalidYtMusicUrl = createValidDatabase({
      availability: { spotify: 'unreleased', youtubeMusic: 'available' },
      links: {
        youtubeMusic: {
          url: 'https://music.youtube.com/search?q=kotoko',
          id: 'dQw4w9WgXcQ',
          verified: true,
        },
      },
    });
    expect(() => validateTrackDatabase(invalidYtMusicUrl)).toThrow();

    // YouTube Music の verified が false
    const unverifiedYtMusicLink = createValidDatabase({
      availability: { spotify: 'unreleased', youtubeMusic: 'available' },
      links: {
        youtubeMusic: {
          url: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
          id: 'dQw4w9WgXcQ',
          verified: false,
        },
      },
    });
    expect(() => validateTrackDatabase(unverifiedYtMusicLink)).toThrow();
  });

  it('test_rejects_invalid_availability_state', () => {
    const invalidAvailability = createValidDatabase();
    const raw = structuredClone(invalidAvailability) as unknown as {
      tracks: Array<{ availability: { spotify: string; youtubeMusic: string } }>;
    };
    raw.tracks[0]!.availability.spotify = 'pending';

    expect(() => validateTrackDatabase(raw)).toThrow();
  });

  it('test_rejects_duplicate_track_ids', () => {
    const db = createValidDatabase();
    db.tracks.push({ ...db.tracks[0]! });

    expect(() => validateTrackDatabase(db)).toThrow();
  });

  it('test_assertGzipBudget_enforces_500kb_limit', () => {
    const smallJson = JSON.stringify(createValidDatabase());
    const result = assertGzipBudget(smallJson, 512_000);
    expect(result.gzipBytes).toBeGreaterThan(0);
    expect(result.gzipBytes).toBeLessThanOrEqual(512_000);

    // 圧縮しにくい決定論的な高エントロピー文字列で上限超過を検証
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    let state = 123456789;
    const chunks: string[] = [];
    for (let i = 0; i < 4096; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      chunks.push(chars[(state >>> 26) & 63]!);
    }
    const incompressiblePayload = JSON.stringify({ data: chunks.join('') });

    expect(() => assertGzipBudget(incompressiblePayload, 1024)).toThrow(
      /exceeds gzip size budget/i,
    );
  });

  it('test_seed_tracks_json_is_valid_and_covers_representative_cases', () => {
    const seedPath = resolve(process.cwd(), 'data/seed-tracks.json');
    const rawJson = readFileSync(seedPath, 'utf8');
    const parsed = validateTrackDatabase(JSON.parse(rawJson));

    // gzip 500KB 予算内であること
    const { gzipBytes } = assertGzipBudget(rawJson, 512_000);
    expect(gzipBytes).toBeLessThanOrEqual(512_000);

    // 代表パターンの網羅チェック
    const byId = new Map(parsed.tracks.map((track) => [track.id, track]));

    // 1. 配信済み KOTOKO / I've 代表曲
    expect(
      parsed.tracks.some(
        (t) =>
          t.artists.includes('KOTOKO') &&
          t.availability.spotify === 'available' &&
          t.availability.youtubeMusic === 'available',
      ),
    ).toBe(true);

    // 2. I've 卒業後 KOTOKO 楽曲（例: Light My Fire）
    expect(parsed.tracks.some((t) => t.title === 'Light My Fire')).toBe(true);

    // 3. サブスク未配信確定の R-18 PCゲーム曲
    expect(
      parsed.tracks.some(
        (t) =>
          t.tieUp?.isR18 === true &&
          t.availability.spotify === 'unreleased' &&
          t.availability.youtubeMusic === 'unreleased',
      ),
    ).toBe(true);

    // 4. 配信未確認（unverified）曲
    expect(
      parsed.tracks.some(
        (t) =>
          t.availability.spotify === 'unverified' ||
          t.availability.youtubeMusic === 'unverified',
      ),
    ).toBe(true);

    // 5. 短タイトル曲（正規化長 <= 4）
    expect(parsed.tracks.some((t) => t.titleNorm.length <= 4)).toBe(true);

    // 6. parentId で原曲に紐づくリミックス版
    const remix = parsed.tracks.find((t) => t.versionType === 'remix');
    expect(remix).toBeDefined();
    expect(remix?.parentId).toBeTruthy();
    expect(byId.has(remix!.parentId!)).toBe(true);
  });
});
