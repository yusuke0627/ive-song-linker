import { describe, expect, it } from 'vitest';
import {
  normalizeText,
  stripTweetNoise,
  toHiragana,
} from '../../src/engine/normalize';
import { buildFallbackSearchLinks } from '../../src/engine/searchLinks';

describe('normalize', () => {
  it('test_normalizeText_handles_nfkc_case_wavedash_and_hyphens', () => {
    // 全角英数・全角ハイフン・大文字を NFKC＋小文字＋半角ハイフンへ統一
    expect(normalizeText('Ｒｅ－ｓｕｂｌｉｍｉｔｙ')).toBe('re-sublimity');
    expect(normalizeText('Re–sublimity — RE—SUBLIMITY')).toBe(
      're-sublimity - re-sublimity',
    );

    // 波ダッシュ・全角チルダを半角チルダに統一しつつ長音記号「ー」は保持
    expect(normalizeText('さくらんぼキッス　〜爆発だも～ん∼')).toBe(
      'さくらんぼキッス ~爆発だも~ん~',
    );
    expect(normalizeText('おねがい☆ティーチャー')).toBe('おねがい☆ティーチャー');
    expect(normalizeText('シード')).toBe('シード');

    // アポストロフィ表記ゆれと余分な空白を正規化
    expect(normalizeText("  I’ve   Sound\t  Track  ")).toBe("i've sound track");
  });

  it('test_toHiragana_converts_fullwidth_and_halfwidth_katakana', () => {
    expect(toHiragana('リサブリ')).toBe('りさぶり');
    expect(toHiragana('ﾘｻﾌﾞﾘ')).toBe('りさぶり');
    expect(toHiragana('さくらんぼキッス')).toBe('さくらんぼきっす');
    expect(toHiragana('シード')).toBe('しーど');
    expect(toHiragana('緋色の空 Re-sublimity')).toBe('緋色の空 Re-sublimity');
  });

  it('test_stripTweetNoise_removes_urls_mentions_hashtags_bullets_and_emojis', () => {
    const rawTweet = [
      '@kotoko_fan おすすめ貼っとく！ https://t.co/abc123XYZ #IveSound #KOTOKO',
      '・Re-sublimity ✨',
      '- Shooting Star 🔥',
      '1. 緋色の空',
      '① Red fraction',
      '♪ さくらんぼキッス 〜爆発だも〜ん〜',
      '🎵 覚えてていいよ 😭',
    ].join('\n');

    const cleaned = stripTweetNoise(rawTweet);
    const lines = cleaned.split('\n');

    expect(cleaned).not.toContain('@kotoko_fan');
    expect(cleaned).not.toContain('https://t.co/abc123XYZ');
    expect(cleaned).not.toContain('#IveSound');
    expect(cleaned).not.toContain('#KOTOKO');
    expect(cleaned).not.toContain('✨');
    expect(cleaned).not.toContain('🎵');

    expect(lines).toContain('Re-sublimity');
    expect(lines).toContain('Shooting Star');
    expect(lines).toContain('緋色の空');
    expect(lines).toContain('Red fraction');
    expect(lines).toContain('さくらんぼキッス 〜爆発だも〜ん〜');
    expect(lines).toContain('覚えてていいよ');
  });

  it('test_stripTweetNoise_returns_empty_for_noise_only_input', () => {
    expect(
      stripTweetNoise('   https://example.com @user #IveSound 🎵✨🔥  '),
    ).toBe('');
  });
});

describe('searchLinks', () => {
  it('test_buildFallbackSearchLinks_encodes_title_and_artist_safely', () => {
    const links = buildFallbackSearchLinks(
      'さくらんぼキッス 〜爆発だも〜ん〜',
      'KOTOKO',
    );
    const expectedQuery = encodeURIComponent(
      'KOTOKO さくらんぼキッス 〜爆発だも〜ん〜',
    );

    expect(links.youtube).toBe(
      `https://www.youtube.com/results?search_query=${expectedQuery}`,
    );
    expect(links.youtubeMusic).toBe(
      `https://music.youtube.com/search?q=${expectedQuery}`,
    );
    expect(links.spotify).toBe(
      `https://open.spotify.com/search/${expectedQuery}`,
    );
  });

  it('test_buildFallbackSearchLinks_handles_missing_artist_and_special_chars', () => {
    const links = buildFallbackSearchLinks('A & B? #1');
    const expectedQuery = encodeURIComponent('A & B? #1');

    expect(links.youtube).toBe(
      `https://www.youtube.com/results?search_query=${expectedQuery}`,
    );
    expect(links.youtubeMusic).toBe(
      `https://music.youtube.com/search?q=${expectedQuery}`,
    );
    expect(links.spotify).toBe(
      `https://open.spotify.com/search/${expectedQuery}`,
    );
  });
});
