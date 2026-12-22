import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SAMPLE_PRESETS } from '../../src/data/samples';
import { parseAndMatchTracks } from '../../src/engine/matcher';
import {
  DEFAULT_MAX_GZIP_BYTES,
  assertGzipBudget,
  validateTrackDatabase,
} from '../../src/schema/trackSchema';

const PUBLIC_DB_PATH = resolve(process.cwd(), 'public/data/tracks.json');

describe('実カタログ public/data/tracks.json 統合検証 (Issue #9)', () => {
  const rawJson = readFileSync(PUBLIC_DB_PATH, 'utf8');
  const db = validateTrackDatabase(JSON.parse(rawJson));

  it('test_passes_schema_validation_gzip_budget_and_has_no_synthetic_seed_links', () => {
    expect(db.tracks.length).toBeGreaterThanOrEqual(500);
    const { gzipBytes } = assertGzipBudget(rawJson, DEFAULT_MAX_GZIP_BYTES);
    expect(gzipBytes).toBeLessThanOrEqual(DEFAULT_MAX_GZIP_BYTES);

    // テスト用シードのダミー URL が本番カタログへ混入していないこと
    const syntheticIdPattern =
      /(?:Seed\d+|Rmx001|Sd0007|LightMyF002|ShootStr003|Hishoku0004|RedFrac0005)$/i;
    for (const track of db.tracks) {
      if (track.links.spotify) {
        expect(track.links.spotify.id).not.toMatch(syntheticIdPattern);
      }
      if (track.links.youtubeMusic) {
        expect(track.links.youtubeMusic.id).not.toMatch(syntheticIdPattern);
      }
    }

    // 実 YouTube Music 直リンクおよび R-18 判定・確定未配信が適切に収録されていること
    const ytAvailable = db.tracks.filter(
      (t) => t.availability.youtubeMusic === 'available',
    ).length;
    const unreleasedCount = db.tracks.filter(
      (t) =>
        t.availability.spotify === 'unreleased' &&
        t.availability.youtubeMusic === 'unreleased',
    ).length;
    const r18Count = db.tracks.filter((t) => t.tieUp?.isR18 === true).length;

    expect(ytAvailable).toBeGreaterThanOrEqual(200);
    expect(unreleasedCount).toBeGreaterThanOrEqual(15);
    expect(r18Count).toBeGreaterThanOrEqual(100);
  });

  it('test_respects_inclusion_and_exclusion_boundaries_in_live_catalog', () => {
    // 非 I've 制作曲「鳥の詩」および外部歌手（黒崎真音・Ray・南條愛乃）は含まれないこと
    expect(db.tracks.some((t) => t.title.includes('鳥の詩'))).toBe(false);
    const excludedArtists = new Set(['黒崎真音', 'ray', '南條愛乃']);
    for (const track of db.tracks) {
      const hasKotoko = track.artists.some((a) => /kotoko/i.test(a));
      if (!hasKotoko) {
        for (const artist of track.artists) {
          expect(excludedArtists.has(artist.toLowerCase())).toBe(false);
        }
      }
    }

    // 主要 I've 歌姫＋KOTOKO 卒業後楽曲が収録されていること
    const artistsSet = new Set(db.tracks.flatMap((t) => t.artists));
    for (const requiredArtist of [
      'KOTOKO',
      '川田まみ',
      'MELL',
      '島みやえい子',
      '詩月カオリ',
      'MOMO',
      'Lia',
      '彩菜',
      'SHIHO',
      'Larval Stage Planning',
      'RINA',
      'IKU',
    ]) {
      expect(artistsSet.has(requiredArtist), `${requiredArtist} が未収録`).toBe(
        true,
      );
    }

    // R-18 / 全年齢の代表判定チェック
    const byId = new Map(db.tracks.map((t) => [t.id, t]));
    expect(byId.get('ive-kotoko-sakuranbo-kiss')?.tieUp?.isR18).toBe(true);
    expect(byId.get('ive-kotoko-face-of-fact')?.tieUp?.isR18).toBe(true);
    expect(byId.get('ive-kotoko-princess-bride')?.tieUp?.isR18).toBe(true);
    expect(byId.get('ive-kotoko-re-sublimity')?.tieUp?.isR18).toBe(false);
    expect(byId.get('ive-kotoko-wing-my-way')?.tieUp?.isR18).toBe(false);
    expect(byId.get('kotoko-light-my-fire')?.tieUp?.isR18).toBe(false);
  });

  it('test_matches_messy_real_world_pastes_against_full_catalog_under_200ms', () => {
    // 1. 代表的な雑コピペ（6曲・略称・感想文混じり）
    const messySix = [
      'I\'veの名曲まとめ！マジで全部神曲😭 #IveSound #KOTOKO',
      '・リサブリ（イントロで鳥肌）',
      '- さくらんぼキッス ← 電波曲の金字塔',
      '① 緋色の空 / 川田まみ',
      '♪ joint',
      '・Red fraction（ブラクラOP）',
      '・ひぐらしのなく頃に',
    ].join('\n');

    const startSix = performance.now();
    const resSix = parseAndMatchTracks(messySix, db);
    const wallSix = performance.now() - startSix;

    expect(resSix.matches.map((m) => m.track.id)).toEqual([
      'ive-kotoko-re-sublimity',
      'ive-kotoko-sakuranbo-kiss',
      'ive-kawada-hishoku-no-sora',
      'ive-mami-kawada-joint',
      'ive-mell-red-fraction',
      'ive-eiko-shimamiya-2b7e7137',
    ]);
    expect(resSix.elapsedMs).toBeLessThan(200);
    expect(wallSix).toBeLessThan(200);

    // 2. 人気ファンエイリアス群の網羅チェック（13曲）
    const fanAliasesPaste = [
      '・シューティングスター',
      '・Agony',
      '・Wing my way',
      '・Face of Fact',
      '・覚えてていいよ',
      '・being',
      '・奈落の花',
      '・Light My Fire',
      '・→unfinished→',
      '・ハヤテのごとく!',
      '・七転八起☆至上主義!',
      '・Princess Bride!',
      '・Short Circuit',
    ].join('\n');

    const startAliases = performance.now();
    const resAliases = parseAndMatchTracks(fanAliasesPaste, db);
    const wallAliases = performance.now() - startAliases;

    expect(resAliases.matches.map((m) => m.track.id)).toEqual([
      'ive-kotoko-shooting-star',
      'ive-kotoko-agony',
      'ive-kotoko-wing-my-way',
      'ive-kotoko-face-of-fact',
      'ive-kotoko-oboetete-iiyo',
      'ive-kotoko-being',
      'ive-eiko-shimamiya-05dcf02d',
      'kotoko-light-my-fire',
      'ive-kotoko-unfinished-3cb9379e',
      'ive-kotoko-5a4d032c',
      'ive-kotoko-1480d753',
      'ive-kotoko-princess-bride',
      'ive-kotoko-short-circuit',
    ]);
    expect(resAliases.elapsedMs).toBeLessThan(200);
    expect(wallAliases).toBeLessThan(200);
  });

  it('test_built_in_sample_presets_contain_zero_r18_tracks_on_full_catalog', () => {
    for (const preset of SAMPLE_PRESETS) {
      const result = parseAndMatchTracks(preset.text, db);
      expect(result.matches.length).toBeGreaterThanOrEqual(4);
      expect(result.elapsedMs).toBeLessThan(200);
      for (const match of result.matches) {
        expect(match.track.tieUp?.isR18 ?? false).toBe(false);
        for (const alt of match.alternatives) {
          expect(alt.tieUp?.isR18 ?? false).toBe(false);
        }
      }
    }
  });
});
