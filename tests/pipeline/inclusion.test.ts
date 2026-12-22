import { describe, expect, it } from 'vitest';
import { shouldIncludeRawTrack } from '../../scripts/pipeline/sources/musicbrainz';
import type { RawTrackCandidate } from '../../scripts/pipeline/types';

/** テスト用の最小 RawTrackCandidate を生成するヘルパー */
function makeRawTrack(overrides: Partial<RawTrackCandidate>): RawTrackCandidate {
  return {
    title: 'Sample Song',
    artists: ['KOTOKO'],
    source: 'musicbrainz',
    ...overrides,
  };
}

describe('shouldIncludeRawTrack（収録境界フィルタ）', () => {
  it('test_includes_ive_vocalists_and_post_ive_kotoko', () => {
    // I've 卒業後の KOTOKO 楽曲（作曲が非 I've・isIveProduced=false でも収録対象）
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({
          title: 'Light My Fire',
          artists: ['KOTOKO'],
          composers: ['ryo (supercell)'],
          arrangers: ['ryo (supercell)'],
          isIveProduced: false,
        }),
      ),
    ).toBe(true);

    // I've 所属・関連ボーカリストの代表曲
    const iveTracks: RawTrackCandidate[] = [
      makeRawTrack({ title: '緋色の空', artists: ['川田まみ'], composers: ['中沢伴行'] }),
      makeRawTrack({ title: 'Red fraction', artists: ['MELL'], composers: ['高瀬一矢'] }),
      makeRawTrack({ title: 'ひぐらしのなく頃に', artists: ['島みやえい子'], composers: ['中沢伴行'] }),
      makeRawTrack({ title: 'Shining stars bless☆', artists: ['詩月カオリ'], composers: ['井内舞子'] }),
      makeRawTrack({ title: 'Velocity of sound', artists: ['MOMO'], composers: ['中沢伴行'] }),
      makeRawTrack({ title: 'Disintegration', artists: ['Lia'], composers: ['高瀬一矢'], isIveProduced: true }),
      makeRawTrack({ title: '風の辿り着く場所', artists: ['彩菜'], isIveProduced: true }),
      makeRawTrack({ title: 'Belvedia', artists: ['SHIHO'], composers: ['高瀬一矢'] }),
      makeRawTrack({ title: 'See You 〜小さな永遠〜', artists: ['外山麻衣'], composers: ['高瀬一矢'] }),
      makeRawTrack({ title: 'isolation', artists: ['怜奈'], composers: ['高瀬一矢'] }),
      makeRawTrack({ title: '君+謎+私でJUMP!!', artists: ['Larval Stage Planning'], composers: ['高瀬一矢'] }),
      makeRawTrack({ title: '光', artists: ['RINA'], composers: ['高瀬一矢'] }),
      makeRawTrack({ title: '音のない夜空に', artists: ['IKU'], composers: ['高瀬一矢'] }),
    ];

    for (const track of iveTracks) {
      expect(shouldIncludeRawTrack(track), `${track.artists.join(', ')} - ${track.title}`).toBe(true);
    }

    // 英語／ローマ字表記のアーティスト名でも含まれる
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({
          title: 'JOINT',
          artists: ['Mami Kawada'],
        }),
      ),
    ).toBe(true);
  });

  it('test_excludes_instrumentals_live_gamesize_and_external_vocalists', () => {
    // インストゥルメンタル／オフボーカル／カラオケ／BGM は除外
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({ title: 'Re-sublimity -instrumental-', artists: ['KOTOKO'] }),
      ),
    ).toBe(false);
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({ title: '緋色の空 (off vocal)', artists: ['川田まみ'] }),
      ),
    ).toBe(false);
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({ title: 'Red fraction (オリジナル・カラオケ)', artists: ['MELL'] }),
      ),
    ).toBe(false);
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({ title: 'BGM 01', artists: ['KOTOKO'], isInstrumental: true }),
      ),
    ).toBe(false);

    // ライブ音源は除外
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({ title: 'Shooting Star (live)', artists: ['KOTOKO'] }),
      ),
    ).toBe(false);
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({ title: '緋色の空 -LIVE at 武道館-', artists: ['川田まみ'] }),
      ),
    ).toBe(false);
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({ title: 'Re-sublimity', artists: ['KOTOKO'], isLive: true }),
      ),
    ).toBe(false);

    // ゲームサイズ単体・TVサイズは除外
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({ title: '涙の誓い (game size)', artists: ['KOTOKO'] }),
      ),
    ).toBe(false);
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({ title: 'さくらんぼキッス ゲームサイズ', artists: ['KOTOKO'] }),
      ),
    ).toBe(false);
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({ title: 'Re-sublimity (TV size)', artists: ['KOTOKO'] }),
      ),
    ).toBe(false);
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({ title: '覚えてていいよ', artists: ['KOTOKO'], isGameSize: true }),
      ),
    ).toBe(false);

    // 非 I've カバーは除外
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({
          title: 'Re-sublimity (Cover)',
          artists: ['Unknown Singer'],
          isIveProduced: false,
        }),
      ),
    ).toBe(false);

    // I've クリエイターが外部歌手へ提供した楽曲は除外
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({
          title: 'Magic∞world',
          artists: ['黒崎真音'],
          composers: ['井内舞子'],
          arrangers: ['井内舞子'],
        }),
      ),
    ).toBe(false);
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({
          title: 'sign',
          artists: ['Ray'],
          composers: ['折戸伸治'],
          arrangers: ['高瀬一矢'],
        }),
      ),
    ).toBe(false);
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({
          title: '君が笑む夕暮れ',
          artists: ['南條愛乃'],
          composers: ['井内舞子'],
          arrangers: ['井内舞子'],
        }),
      ),
    ).toBe(false);

    // KOTOKO 以外のボーカリストで明示的に非 I've 制作と判定された曲は除外
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({
          title: '鳥の詩',
          artists: ['Lia'],
          composers: ['折戸伸治'],
          arrangers: ['高瀬一矢'],
          isIveProduced: false,
        }),
      ),
    ).toBe(false);
  });

  it('test_does_not_falsely_exclude_normal_titles_containing_live_substring', () => {
    // タイトル語中に "live" を含む通常の楽曲は誤って除外しない
    expect(
      shouldIncludeRawTrack(
        makeRawTrack({
          title: 'ALIVE',
          artists: ['KOTOKO'],
        }),
      ),
    ).toBe(true);
  });
});
