import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAndMatchTracks } from '../../src/engine/matcher';
import type { TrackDatabase, TrackRecord } from '../../src/types/track';

/** data/seed-tracks.json を読み込んでテスト用 DB を生成する */
function loadSeedDb(): TrackDatabase {
  const seedPath = resolve(process.cwd(), 'data/seed-tracks.json');
  return JSON.parse(readFileSync(seedPath, 'utf8')) as TrackDatabase;
}

/** 任意のテスト楽曲を追加した DB を生成するヘルパー */
function withExtraTracks(
  baseDb: TrackDatabase,
  extraTracks: TrackRecord[],
): TrackDatabase {
  return {
    ...baseDb,
    tracks: [...baseDb.tracks, ...extraTracks],
  };
}

/** テスト用の最小 TrackRecord を組み立てるヘルパー */
function makeTrack(
  partial: Partial<TrackRecord> & Pick<TrackRecord, 'id' | 'title' | 'titleNorm'>,
): TrackRecord {
  return {
    titleKana: '',
    titleRomaji: partial.titleNorm,
    aliases: [],
    artists: ['KOTOKO'],
    artistRomaji: ['KOTOKO'],
    composers: ['高瀬一矢'],
    arrangers: ['高瀬一矢'],
    tieUp: null,
    albums: [],
    versionType: 'original',
    parentId: null,
    availability: {
      spotify: 'unverified',
      youtubeMusic: 'unverified',
    },
    links: {},
    ...partial,
  };
}

describe('matcher', () => {
  const seedDb = loadSeedDb();

  it('test_parses_newline_bulleted_5_to_6_songs', () => {
    const paste = [
      '・Ｒｅ－ｓｕｂｌｉｍｉｔｙ（イントロで鳥肌）',
      '- Shooting Star ← 思い出の曲',
      '* 緋色の空',
      '1. Red fraction',
      '① さくらんぼキッス ~爆発だも~ん~ これぞ電波曲！',
      '♪ 覚えてていいよ',
    ].join('\n');

    const result = parseAndMatchTracks(paste, seedDb);
    const matchedIds = result.matches.map((m) => m.track.id);

    expect(matchedIds).toEqual([
      'ive-kotoko-re-sublimity',
      'ive-kotoko-shooting-star',
      'ive-kawada-hishoku-no-sora',
      'ive-mell-red-fraction',
      'ive-kotoko-sakuranbo-kiss',
      'ive-kotoko-oboetete-iiyo',
    ]);
    expect(result.unmatched).toHaveLength(0);
  });

  it('test_parses_single_line_mixed_prose_and_quotes', () => {
    const paste =
      '「Re-sublimity」「Shooting Star」あとさくらんぼキッスと緋色の空';

    const result = parseAndMatchTracks(paste, seedDb);
    const matchedIds = result.matches.map((m) => m.track.id);

    expect(matchedIds).toEqual([
      'ive-kotoko-re-sublimity',
      'ive-kotoko-shooting-star',
      'ive-kotoko-sakuranbo-kiss',
      'ive-kawada-hishoku-no-sora',
    ]);
    expect(result.unmatched).toHaveLength(0);

    // スラッシュや読点区切りの1行リストも抽出できること
    const slashResult = parseAndMatchTracks(
      'Re-sublimity / 緋色の空、Red fraction',
      seedDb,
    );
    expect(slashResult.matches.map((m) => m.track.id)).toEqual([
      'ive-kotoko-re-sublimity',
      'ive-kawada-hishoku-no-sora',
      'ive-mell-red-fraction',
    ]);
  });

  it('test_parses_full_tweet_with_mentions_hashtags_urls', () => {
    const tweet = [
      '@music_lover I\'veのおすすめ曲まとめ貼っとくね！ https://t.co/xyz987',
      'まずはさくらんぼキッスとリサブリを絶対に聴いてほしい✨',
      'あと覚えてていいよも名曲すぎる😭 #IveSound #KOTOKO',
    ].join('\n');

    const result = parseAndMatchTracks(tweet, seedDb);
    const matchedIds = result.matches.map((m) => m.track.id);

    expect(matchedIds).toEqual([
      'ive-kotoko-sakuranbo-kiss',
      'ive-kotoko-re-sublimity',
      'ive-kotoko-oboetete-iiyo',
    ]);
    expect(result.unmatched).toHaveLength(0);
  });

  it('test_matches_orthographic_script_and_typo_variations', () => {
    const paste = [
      'ﾘｻﾌﾞﾘ',
      'ひしょくのそら',
      'オボエテテイイヨ',
      'namida no chikai',
      'Shoting Star',
      'Red fracton',
    ].join('\n');

    const result = parseAndMatchTracks(paste, seedDb);
    const matchedIds = result.matches.map((m) => m.track.id);

    expect(matchedIds).toEqual([
      'ive-kotoko-re-sublimity',
      'ive-kawada-hishoku-no-sora',
      'ive-kotoko-oboetete-iiyo',
      'ive-kotoko-namida-no-chikai',
      'ive-kotoko-shooting-star',
      'ive-mell-red-fraction',
    ]);

    const shootingMatch = result.matches.find(
      (m) => m.track.id === 'ive-kotoko-shooting-star',
    );
    expect(shootingMatch?.matchReason).toBe('fuzzy');
  });

  it('test_matches_tieup_work_mentions_without_parenthetical_ghosts', () => {
    // 作品名のみの言及でタイアップ曲を提案し、同一作品の他曲は alternatives に入る
    const tieUpOnly = parseAndMatchTracks('神無月の巫女\nBLACK LAGOON', seedDb);
    expect(tieUpOnly.matches.map((m) => m.track.id)).toEqual([
      'ive-kotoko-re-sublimity',
      'ive-mell-red-fraction',
    ]);
    expect(tieUpOnly.matches[0]?.matchReason).toBe('tieUp');
    expect(
      tieUpOnly.matches[0]?.alternatives.some((t) => t.id === 'ive-kotoko-agony'),
    ).toBe(true);

    // 曲名の後ろに括弧で作品名を併記した場合、同じ作品の別曲（agony）が誤って別カード化されないこと
    const annotated = parseAndMatchTracks('・Re-sublimity（神無月の巫女）', seedDb);
    expect(annotated.matches).toHaveLength(1);
    expect(annotated.matches[0]?.track.id).toBe('ive-kotoko-re-sublimity');
  });

  it('test_boosts_artist_cooccurrence_and_prefers_original_version', () => {
    // 同名異曲（アーティスト違い）とリミックス版を含む DB で検証
    const customDb = withExtraTracks(seedDb, [
      makeTrack({
        id: 'ive-kawada-shooting-star-alt',
        title: 'Shooting Star',
        titleNorm: 'shooting star',
        titleKana: 'しゅーてぃんぐすたー',
        artists: ['川田まみ'],
        artistRomaji: ['Mami Kawada'],
      }),
    ]);

    // 川田まみ指定時は川田まみ版が最優先、KOTOKO 版が alternatives に入る
    const kawadaResult = parseAndMatchTracks(
      '川田まみ / Shooting Star',
      customDb,
    );
    expect(kawadaResult.matches).toHaveLength(1);
    expect(kawadaResult.matches[0]?.track.id).toBe(
      'ive-kawada-shooting-star-alt',
    );
    expect(
      kawadaResult.matches[0]?.alternatives.some(
        (t) => t.id === 'ive-kotoko-shooting-star',
      ),
    ).toBe(true);

    // KOTOKO 指定時は KOTOKO 版が最優先
    const kotokoResult = parseAndMatchTracks(
      'KOTOKO の Shooting Star が最高',
      customDb,
    );
    expect(kotokoResult.matches).toHaveLength(1);
    expect(kotokoResult.matches[0]?.track.id).toBe('ive-kotoko-shooting-star');

    // 原曲とリミックス版がある場合、原曲が優先されリミックスは alternatives に格納される
    const remixCheck = parseAndMatchTracks('Re-sublimity', seedDb);
    expect(remixCheck.matches).toHaveLength(1);
    expect(remixCheck.matches[0]?.track.id).toBe('ive-kotoko-re-sublimity');
    expect(remixCheck.matches[0]?.track.versionType).toBe('original');
    expect(
      remixCheck.matches[0]?.alternatives.some(
        (t) => t.id === 'ive-kotoko-re-sublimity-remix',
      ),
    ).toBe(true);
  });

  it('test_prevents_short_title_false_positives_in_prose', () => {
    // Review Focus #1: 短タイトル（正規化長 <= 4）の一般文中での誤爆防止
    const shortDb = withExtraTracks(seedDb, [
      makeTrack({
        id: 'ive-test-a',
        title: 'a',
        titleNorm: 'a',
        artists: ['KOTOKO'],
        artistRomaji: ['KOTOKO'],
      }),
      makeTrack({
        id: 'ive-test-no',
        title: 'no',
        titleNorm: 'no',
        artists: ['KOTOKO'],
        artistRomaji: ['KOTOKO'],
      }),
      makeTrack({
        id: 'ive-test-wing',
        title: 'Wing',
        titleNorm: 'wing',
        artists: ['KOTOKO'],
        artistRomaji: ['KOTOKO'],
      }),
      makeTrack({
        id: 'ive-test-days',
        title: 'days',
        titleNorm: 'days',
        artists: ['MELL'],
        artistRomaji: ['MELL'],
      }),
    ]);

    // 通常の英語・日本語の感想文（KOTOKO への言及があっても一般語として誤爆しないこと）
    const prose = [
      'This is a great playlist with no skips these days, love the wing vibe!',
      '今日は羽を伸ばしてのんびり過ごしたよ。シード権も取れたし最高！',
      'KOTOKO is a legendary singer with no rival in these days.',
    ].join('\n');

    const proseResult = parseAndMatchTracks(prose, shortDb);
    expect(proseResult.matches).toHaveLength(0);

    // 単独行の短タイトルはマッチすること
    const standaloneResult = parseAndMatchTracks('Wing\n・羽\n1. SEED', shortDb);
    expect(standaloneResult.matches.map((m) => m.track.id)).toEqual([
      'ive-test-wing',
      'ive-kotoko-hane',
      'ive-kawada-seed',
    ]);

    // 明示的な引用符付きはマッチすること
    const quotedResult = parseAndMatchTracks(
      'やっぱり「Wing」と『羽』と"days"と「a」と「no」が好き',
      shortDb,
    );
    expect(quotedResult.matches.map((m) => m.track.id)).toEqual([
      'ive-test-wing',
      'ive-kotoko-hane',
      'ive-test-days',
      'ive-test-a',
      'ive-test-no',
    ]);

    // 明示的なアーティスト併記ペアはマッチすること（改行・1行読点区切り・文中助詞「の」直結）
    const artistPairedResult = parseAndMatchTracks(
      'Wing / KOTOKO\n川田まみ - SEED\nKOTOKOの羽',
      shortDb,
    );
    expect(artistPairedResult.matches.map((m) => m.track.id)).toEqual([
      'ive-test-wing',
      'ive-kawada-seed',
      'ive-kotoko-hane',
    ]);

    const inlinePairedResult = parseAndMatchTracks(
      'Wing / KOTOKO、川田まみ / SEED\n今日はKOTOKOの羽も聴いたよ',
      shortDb,
    );
    expect(inlinePairedResult.matches.map((m) => m.track.id)).toEqual([
      'ive-test-wing',
      'ive-kawada-seed',
      'ive-kotoko-hane',
    ]);
  });

  it('test_deduplicates_repeated_and_overlapping_mentions', () => {
    // Review Focus #2: 同一曲の重複言及と重なりスパンのゴースト防止
    const overlapDb = withExtraTracks(seedDb, [
      makeTrack({
        id: 'ive-test-star',
        title: 'Star',
        titleNorm: 'star',
        artists: ['KOTOKO'],
        artistRomaji: ['KOTOKO'],
      }),
      makeTrack({
        id: 'ive-test-fire',
        title: 'Fire',
        titleNorm: 'fire',
        artists: ['MELL'],
        artistRomaji: ['MELL'],
      }),
    ]);

    const repeated = parseAndMatchTracks(
      '「Re-sublimity」神曲！リサブリ最高！Re-sublimity何回でも聴ける！',
      overlapDb,
    );
    expect(repeated.matches).toHaveLength(1);
    expect(repeated.matches[0]?.track.id).toBe('ive-kotoko-re-sublimity');

    // 長い曲名（Shooting Star / Light My Fire）の一部（Star / Fire）がゴースト一致しないこと
    const overlap = parseAndMatchTracks(
      'Shooting Star と Light My Fire と さくらんぼキッス 〜爆発だも〜ん〜',
      overlapDb,
    );
    expect(overlap.matches.map((m) => m.track.id)).toEqual([
      'ive-kotoko-shooting-star',
      'kotoko-light-my-fire',
      'ive-kotoko-sakuranbo-kiss',
    ]);
  });

  it('test_handles_empty_noise_and_10000_char_paste_under_200ms', () => {
    // Review Focus #5: 空入力・ノイズのみ・10,000 文字ペースト耐性
    for (const emptyOrNoise of [
      '',
      '   \n\t  \n  ',
      'https://t.co/abc123 https://example.com/test',
      '#IveSound #KOTOKO @fan_account',
      '🎵🎶✨🔥😭😭😭🙏🙏🙏',
    ]) {
      const res = parseAndMatchTracks(emptyOrNoise, seedDb);
      expect(res.matches).toHaveLength(0);
      expect(res.unmatched).toHaveLength(0);
      expect(res.elapsedMs).toBeLessThan(200);
    }

    // 10,000 文字超の雑コピペ（複数曲＋長文感想＋ノイズを反復）
    const block =
      '@user 今日もI\'veの名曲を語っていくよ！ https://t.co/abcdef #IveSound\n' +
      '・Re-sublimity は本当に色褪せない名曲ですよね✨\n' +
      'あと「Shooting Star」と緋色の空とRed fractionも最高すぎる😭\n' +
      '昔PCゲームでさくらんぼキッスを聴いた衝撃は今でも忘れられないです。\n';
    const largePaste = block.repeat(Math.ceil(10_500 / block.length));
    expect(largePaste.length).toBeGreaterThanOrEqual(10_000);

    const start = performance.now();
    const largeResult = parseAndMatchTracks(largePaste, seedDb);
    const wallMs = performance.now() - start;

    expect(largeResult.matches.map((m) => m.track.id)).toEqual([
      'ive-kotoko-re-sublimity',
      'ive-kotoko-shooting-star',
      'ive-kawada-hishoku-no-sora',
      'ive-mell-red-fraction',
      'ive-kotoko-sakuranbo-kiss',
    ]);
    expect(largeResult.elapsedMs).toBeLessThan(200);
    expect(wallMs).toBeLessThan(200);

    // 1,000 曲規模の大規模 DB に対する 10,000 文字ペーストでも 200ms 未満で完了すること
    const syntheticTracks: TrackRecord[] = Array.from({ length: 1000 }, (_, i) =>
      makeTrack({
        id: `ive-synthetic-${i}`,
        title: `Synthetic Track Title ${i}`,
        titleNorm: `synthetic track title ${i}`,
        titleRomaji: `synthetic track title ${i}`,
        artists: [`Synthetic Artist ${i % 25}`],
        artistRomaji: [`Synthetic Artist ${i % 25}`],
      }),
    );
    const largeDb = withExtraTracks(seedDb, syntheticTracks);
    const largeDbStart = performance.now();
    const largeDbResult = parseAndMatchTracks(largePaste, largeDb);
    const largeDbWallMs = performance.now() - largeDbStart;

    expect(largeDbResult.matches.map((m) => m.track.id)).toEqual([
      'ive-kotoko-re-sublimity',
      'ive-kotoko-shooting-star',
      'ive-kawada-hishoku-no-sora',
      'ive-mell-red-fraction',
      'ive-kotoko-sakuranbo-kiss',
    ]);
    expect(largeDbResult.elapsedMs).toBeLessThan(200);
    expect(largeDbWallMs).toBeLessThan(200);
  });

  it('test_preserves_plausible_unmatched_fragments_with_youtube_search_url', () => {
    const paste = [
      'おはようございます！今日もおすすめ貼ります！ https://t.co/abc #IveSound',
      '・Re-sublimity',
      '・未知のI\'ve幻の名曲',
      '「架空のアンセム」も聴いてみて！',
      'Shooting Star / 存在しないシークレット曲 / 緋色の空',
      'どれも最高すぎて選べないですね😭',
      'KOTOKO',
    ].join('\n');

    const result = parseAndMatchTracks(paste, seedDb);

    expect(result.matches.map((m) => m.track.id)).toEqual([
      'ive-kotoko-re-sublimity',
      'ive-kotoko-shooting-star',
      'ive-kawada-hishoku-no-sora',
    ]);

    const unmatchedTexts = result.unmatched.map((u) => u.text);
    expect(unmatchedTexts).toContain("未知のI've幻の名曲");
    expect(unmatchedTexts).toContain('架空のアンセム');
    expect(unmatchedTexts).toContain('存在しないシークレット曲');

    // 単なる挨拶・感想・URL・アーティスト単体は未特定リストに混入しないこと
    expect(unmatchedTexts.some((t) => t.includes('おはよう'))).toBe(false);
    expect(unmatchedTexts.some((t) => t.includes('選べない'))).toBe(false);
    expect(unmatchedTexts.some((t) => t === 'KOTOKO')).toBe(false);

    for (const frag of result.unmatched) {
      expect(frag.youtubeSearchUrl).toBe(
        `https://www.youtube.com/results?search_query=${encodeURIComponent(frag.text)}`,
      );
    }
    expect(result.resolvedArtist).toBeNull();
  });

  it('test_resolves_single_unambiguous_artist_for_unmatched_fragments', () => {
    // 1. テキスト内に単一アーティストが明示され、一致曲も同じアーティストの場合
    const explicitAndMatched = parseAndMatchTracks(
      'KOTOKOの隠れた名曲\nRe-sublimity\n未知のデモ曲',
      seedDb,
    );
    expect(explicitAndMatched.resolvedArtist).toBe('KOTOKO');
    const demoFrag = explicitAndMatched.unmatched.find(
      (u) => u.text === '未知のデモ曲',
    );
    expect(demoFrag).toBeDefined();
    expect(demoFrag?.inferredArtist).toBe('KOTOKO');
    expect(demoFrag?.youtubeSearchUrl).toBe(
      `https://www.youtube.com/results?search_query=${encodeURIComponent('KOTOKO 未知のデモ曲')}`,
    );

    // 2. DB 一致曲がなくても、テキスト内に単一の既知アーティストが明示されていれば確定する
    const explicitOnly = parseAndMatchTracks(
      'KOTOKOのレア音源まとめ\n・未知のライブ限定曲',
      seedDb,
    );
    expect(explicitOnly.matches).toHaveLength(0);
    expect(explicitOnly.resolvedArtist).toBe('KOTOKO');
    expect(explicitOnly.unmatched[0]?.inferredArtist).toBe('KOTOKO');
    expect(explicitOnly.unmatched[0]?.youtubeSearchUrl).toBe(
      `https://www.youtube.com/results?search_query=${encodeURIComponent('KOTOKO 未知のライブ限定曲')}`,
    );

    // 3. 同一アーティストの日本語表記とローマ字表記が混在しても単一アーティストとして確定する
    const sameArtistBilingual = parseAndMatchTracks(
      '川田まみ / Mami Kawada の名曲\n・未知の未発表曲',
      seedDb,
    );
    expect(sameArtistBilingual.resolvedArtist).toBe('川田まみ');

    // 4. 歌手名の直接記述がなくても、一致した全楽曲の歌手が単独一致すれば確定する
    const unanimousMatches = parseAndMatchTracks(
      '・Re-sublimity\n・Shooting Star\n・未知のシークレット曲',
      seedDb,
    );
    expect(unanimousMatches.resolvedArtist).toBe('KOTOKO');
    expect(unanimousMatches.unmatched[0]?.inferredArtist).toBe('KOTOKO');
    expect(unanimousMatches.unmatched[0]?.youtubeSearchUrl).toBe(
      `https://www.youtube.com/results?search_query=${encodeURIComponent('KOTOKO 未知のシークレット曲')}`,
    );
  });

  it('test_returns_null_resolved_artist_when_multiple_or_unknown_artists', () => {
    // 1. 複数の異なるアーティストがテキスト内で言及・一致した場合は必ず null（誤付与防止）
    const multiMention = parseAndMatchTracks(
      'KOTOKOのRe-sublimityと川田まみの緋色の空と未知の曲',
      seedDb,
    );
    expect(multiMention.resolvedArtist).toBeNull();

    // 2. 複数アーティストの楽曲が一致し、未特定曲も含まれる場合
    const multiMatchedWithUnmatched = parseAndMatchTracks(
      '・Re-sublimity\n・緋色の空\n・未知の曲',
      seedDb,
    );
    expect(multiMatchedWithUnmatched.resolvedArtist).toBeNull();
    expect(multiMatchedWithUnmatched.unmatched).toHaveLength(1);
    expect(multiMatchedWithUnmatched.unmatched[0]?.inferredArtist).toBeUndefined();
    expect(multiMatchedWithUnmatched.unmatched[0]?.youtubeSearchUrl).toBe(
      `https://www.youtube.com/results?search_query=${encodeURIComponent('未知の曲')}`,
    );

    // 3. 言及された歌手と一致曲の歌手が食い違う場合も null
    const conflicting = parseAndMatchTracks(
      'KOTOKO特集\n緋色の空\n・未知の曲',
      seedDb,
    );
    expect(conflicting.resolvedArtist).toBeNull();

    // 4. 歌手名も一致曲も存在しない場合・空入力は null
    expect(parseAndMatchTracks('・未知の曲A\n・未知の曲B', seedDb).resolvedArtist).toBeNull();
    expect(parseAndMatchTracks('', seedDb).resolvedArtist).toBeNull();
  });
});
