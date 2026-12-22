import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../src/App';
import { SAMPLE_PRESETS } from '../../src/data/samples';
import { parseAndMatchTracks } from '../../src/engine/matcher';
import { detectInitialLocale } from '../../src/i18n/messages';
import type { TrackDatabase } from '../../src/types/track';
import {
  READ_TRACKS_STORAGE_KEY,
  buildUnmatchedReadKey,
} from '../../src/utils/readTracks';

/** data/seed-tracks.json を読み込んでテスト用 DB を生成する */
function loadSeedDb(): TrackDatabase {
  const seedPath = resolve(process.cwd(), 'data/seed-tracks.json');
  return JSON.parse(readFileSync(seedPath, 'utf8')) as TrackDatabase;
}

/** public/data/tracks.json を読み込んで配信用 DB との整合性も検証できるようにする */
function loadPublicDb(): TrackDatabase {
  const publicPath = resolve(process.cwd(), 'public/data/tracks.json');
  return JSON.parse(readFileSync(publicPath, 'utf8')) as TrackDatabase;
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('App UI (Task 4)', () => {
  const seedDb = loadSeedDb();

  it('test_renders_parsed_tracks_with_direct_and_fallback_links', async () => {
    const user = userEvent.setup();
    render(<App initialDb={seedDb} initialLocale="ja" />);

    const textarea = screen.getByRole('textbox', {
      name: /曲リスト・Xの投稿を貼り付け/i,
    });

    // 配信済み・未配信・未確認・片方配信の混在する 6 曲リストを貼り付ける
    const mixedPaste = [
      '・Re-sublimity',
      '- Shooting Star',
      '① 緋色の空',
      '♪ さくらんぼキッス',
      '・覚えてていいよ',
      '・SEED / 川田まみ',
    ].join('\n');

    await user.click(textarea);
    await user.paste(mixedPaste);

    // 1. 両方 available（Re-sublimity）: YouTube Music / Spotify の直リンクが表示されること
    const resubCard = screen.getByTestId('track-card-ive-kotoko-re-sublimity');
    const resubYtLink = within(resubCard).getByRole('link', {
      name: 'YouTube Music (Re-sublimity)',
    });
    const resubSpotifyLink = within(resubCard).getByRole('link', {
      name: 'Spotify (Re-sublimity)',
    });
    expect(resubYtLink).toHaveAttribute(
      'href',
      'https://music.youtube.com/watch?v=ReSubSeed01',
    );
    expect(resubYtLink).toHaveAttribute('target', '_blank');
    expect(resubYtLink).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(resubSpotifyLink).toHaveAttribute(
      'href',
      'https://open.spotify.com/track/1ReSublimitySeed000001',
    );
    expect(resubSpotifyLink).toHaveAttribute('target', '_blank');

    // 2. 両方 unreleased（さくらんぼキッス）: 「サブスク未配信」バッジ・収録CD・YouTube 検索リンクが表示されること
    const sakuranboCard = screen.getByTestId('track-card-ive-kotoko-sakuranbo-kiss');
    expect(within(sakuranboCard).getByText('サブスク未配信')).toBeInTheDocument();
    expect(within(sakuranboCard).getByText(/SHORT CIRCUIT/)).toBeInTheDocument();
    const ytFallbackLink = within(sakuranboCard).getByRole('link', {
      name: /YouTube で検索/i,
    });
    expect(ytFallbackLink.getAttribute('href')).toContain(
      'https://www.youtube.com/results?search_query=',
    );
    expect(ytFallbackLink).toHaveAttribute('target', '_blank');

    // 3. 両方 unverified（SEED）: 「配信未確認」バッジと YT Music / Spotify 検索フォールバックが表示されること
    const seedCard = screen.getByTestId('track-card-ive-kawada-seed');
    expect(within(seedCard).getByText('配信未確認')).toBeInTheDocument();
    const seedYtmSearch = within(seedCard).getByRole('link', {
      name: /YouTube Music で検索/i,
    });
    const seedSpotifySearch = within(seedCard).getByRole('link', {
      name: /Spotify で検索/i,
    });
    expect(seedYtmSearch.getAttribute('href')).toContain(
      'https://music.youtube.com/search?q=',
    );
    expect(seedSpotifySearch.getAttribute('href')).toContain(
      'https://open.spotify.com/search/',
    );

    // 4. 片方のみ配信（覚えてていいよ: Spotify available + YT Music unverified）
    const oboeteteCard = screen.getByTestId('track-card-ive-kotoko-oboetete-iiyo');
    const oboeteteSpotify = within(oboeteteCard).getByRole('link', {
      name: /Spotify/i,
    });
    expect(oboeteteSpotify).toHaveAttribute(
      'href',
      'https://open.spotify.com/track/6OboeteteIiyoSeed00006',
    );
    expect(within(oboeteteCard).getByText(/配信未確認/)).toBeInTheDocument();
    const oboeteteYtmSearch = within(oboeteteCard).getByRole('link', {
      name: /YouTube Music で検索/i,
    });
    expect(oboeteteYtmSearch.getAttribute('href')).toContain(
      'https://music.youtube.com/search?q=',
    );
  });

  it('test_shows_r18_tieup_by_default_and_masks_when_global_toggle_is_off', async () => {
    const user = userEvent.setup();
    render(<App initialDb={seedDb} initialLocale="ja" />);

    // 初期表示でヘッダーの全体 R-18 表示トグルが ON（checked）であること
    const globalR18Switch = screen.getByRole('switch', {
      name: /R-18 作品名を表示/i,
    });
    expect(globalR18Switch).toBeChecked();

    const textarea = screen.getByRole('textbox', {
      name: /曲リスト・Xの投稿を貼り付け/i,
    });
    await user.click(textarea);
    await user.paste('さくらんぼキッス\n涙の誓い');

    // 初期表示では R-18 タイアップ作品名がそのまま表示され、伏せボタンは表示されないこと
    const sakuranboTitle = 'カラフルキッス 〜12コの胸キュン!〜';
    const namidaTitle = 'とらいあんぐるハート3 〜Sweet Songs Forever〜';
    const sakuranboCard = screen.getByTestId('track-card-ive-kotoko-sakuranbo-kiss');
    const namidaCard = screen.getByTestId('track-card-ive-kotoko-namida-no-chikai');

    expect(within(sakuranboCard).getByText(sakuranboTitle)).toBeInTheDocument();
    expect(within(sakuranboCard).getByText('R-18')).toBeInTheDocument();
    expect(within(namidaCard).getByText(namidaTitle)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /R-18 PCゲーム（タップで表示）/i }),
    ).not.toBeInTheDocument();

    // ヘッダーの全体 R-18 トグルを OFF にすると、全 R-18 作品名が DOM から伏せられタップボタンが出ること
    await user.click(globalR18Switch);
    expect(globalR18Switch).not.toBeChecked();
    expect(screen.queryByText(sakuranboTitle)).not.toBeInTheDocument();
    expect(screen.queryByText(namidaTitle)).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain('カラフルキッス');
    expect(document.body.innerHTML).not.toContain('とらいあんぐるハート3');

    const revealButton = within(sakuranboCard).getByRole('button', {
      name: /R-18 PCゲーム（タップで表示）/i,
    });
    expect(revealButton).toBeInTheDocument();
    expect(
      within(namidaCard).getByRole('button', {
        name: /R-18 PCゲーム（タップで表示）/i,
      }),
    ).toBeInTheDocument();

    // 全体トグル OFF の状態でカード単位のタップにより該当カードのみ R-18 作品名が表示されること
    await user.click(revealButton);
    expect(within(sakuranboCard).getByText(sakuranboTitle)).toBeInTheDocument();
    // もう片方のカードはまだ伏せられたままであること
    expect(screen.queryByText(namidaTitle)).not.toBeInTheDocument();

    // 個別カードの「伏せる」ボタンで再び伏せ表示に戻ること
    const hideButton = within(sakuranboCard).getByRole('button', {
      name: '伏せる',
    });
    await user.click(hideButton);
    expect(within(sakuranboCard).queryByText(sakuranboTitle)).not.toBeInTheDocument();
    expect(
      within(sakuranboCard).getByRole('button', {
        name: /R-18 PCゲーム（タップで表示）/i,
      }),
    ).toBeInTheDocument();

    // 個別展開後に全体トグルを ON→OFF と切り替えても、すべての R-18 作品名が伏せられること
    await user.click(
      within(sakuranboCard).getByRole('button', {
        name: /R-18 PCゲーム（タップで表示）/i,
      }),
    );
    expect(within(sakuranboCard).getByText(sakuranboTitle)).toBeInTheDocument();

    await user.click(globalR18Switch);
    expect(globalR18Switch).toBeChecked();
    expect(screen.getByText(sakuranboTitle)).toBeInTheDocument();
    expect(screen.getByText(namidaTitle)).toBeInTheDocument();

    await user.click(globalR18Switch);
    expect(globalR18Switch).not.toBeChecked();
    expect(screen.queryByText(sakuranboTitle)).not.toBeInTheDocument();
    expect(screen.queryByText(namidaTitle)).not.toBeInTheDocument();
  });

  it('test_sample_demos_contain_no_r18_tracks', () => {
    const publicDb = loadPublicDb();
    expect(SAMPLE_PRESETS.length).toBeGreaterThanOrEqual(2);

    // Review Focus #4: すべてのサンプルデモプリセットで R-18 曲が 0 件であることを保証する
    for (const preset of SAMPLE_PRESETS) {
      for (const db of [seedDb, publicDb]) {
        const result = parseAndMatchTracks(preset.text, db);
        expect(result.matches.length).toBeGreaterThanOrEqual(4);

        for (const match of result.matches) {
          expect(
            match.track.tieUp?.isR18 ?? false,
            `サンプル "${preset.id}" に R-18 楽曲 "${match.track.id}" が含まれています`,
          ).toBe(false);

          for (const alt of match.alternatives) {
            expect(
              alt.tieUp?.isR18 ?? false,
              `サンプル "${preset.id}" の別候補に R-18 楽曲 "${alt.id}" が含まれています`,
            ).toBe(false);
          }
        }
      }
    }
  });

  it('test_switches_between_japanese_and_english_ui', async () => {
    const user = userEvent.setup();
    render(<App initialDb={seedDb} initialLocale="ja" />);

    // ブラウザ言語自動判定ヘルパーの挙動も検証する
    expect(detectInitialLocale('ja-JP')).toBe('ja');
    expect(detectInitialLocale('en-US')).toBe('en');
    expect(detectInitialLocale('fr-FR')).toBe('en');

    // 初期状態（日本語 UI）のラベルと CC-BY-SA フッターを確認
    expect(
      screen.getByRole('button', { name: /クリップボードから貼り付け/i }),
    ).toBeInTheDocument();
    const footer = screen.getByRole('contentinfo');
    expect(within(footer).getByText(/CC BY-SA/i)).toBeInTheDocument();
    expect(within(footer).getByText(/Wikipedia/i)).toBeInTheDocument();
    expect(within(footer).getByText(/MusicBrainz/i)).toBeInTheDocument();
    expect(within(footer).getByText(/VNDB/i)).toBeInTheDocument();

    // 英語へ切り替え
    const enButton = screen.getByRole('button', { name: 'EN' });
    await user.click(enButton);

    expect(document.documentElement.lang).toBe('en');
    expect(
      screen.getByRole('button', { name: /Paste from clipboard/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: /Show R-18 titles/i }),
    ).toBeInTheDocument();
    expect(within(footer).getByText(/CC BY-SA/i)).toBeInTheDocument();

    // 英語 UI でペーストしても日本語／英語曲名を仕分けでき、英語バッジが出ること
    const textarea = screen.getByRole('textbox', {
      name: /Paste song list or X post/i,
    });
    await user.click(textarea);
    await user.paste('さくらんぼキッス\n緋色の空');

    const sakuranboCard = screen.getByTestId('track-card-ive-kotoko-sakuranbo-kiss');
    expect(within(sakuranboCard).getByText('Not on streaming')).toBeInTheDocument();
    // 初期状態（R-18 表示 ON）では英語のカテゴリバッジと作品名が表示されること
    expect(within(sakuranboCard).getByText('PC Game')).toBeInTheDocument();
    expect(
      within(sakuranboCard).getByText('カラフルキッス 〜12コの胸キュン!〜'),
    ).toBeInTheDocument();

    // 全体 R-18 トグルを OFF にすると英語の伏せボタンが表示されること
    const enR18Switch = screen.getByRole('switch', { name: /Show R-18 titles/i });
    expect(enR18Switch).toBeChecked();
    await user.click(enR18Switch);
    expect(
      within(sakuranboCard).getByRole('button', {
        name: /R-18 PC Game \(Tap to reveal\)/i,
      }),
    ).toBeInTheDocument();

    // 再び日本語へ戻す
    const jaButton = screen.getByRole('button', { name: '日本語' });
    await user.click(jaButton);
    expect(document.documentElement.lang).toBe('ja');
    expect(within(sakuranboCard).getByText('サブスク未配信')).toBeInTheDocument();
  });

  it('test_expands_alternative_candidates_and_shows_unmatched_section', async () => {
    const user = userEvent.setup();
    render(<App initialDb={seedDb} initialLocale="ja" />);

    const textarea = screen.getByRole('textbox', {
      name: /曲リスト・Xの投稿を貼り付け/i,
    });
    await user.click(textarea);
    await user.paste('・Re-sublimity\n・幻のI\'ve未登録ソング');

    // Re-sublimity の折りたたみ「他の候補・別バージョン (1件)」を展開してリミックスを確認する
    const resubCard = screen.getByTestId('track-card-ive-kotoko-re-sublimity');
    const summary = within(resubCard).getByText(/他の候補・別バージョン \(1件\)/);
    const details = summary.closest('details');
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute('open');

    await user.click(summary);
    expect(details).toHaveAttribute('open');
    expect(within(resubCard).getByText('Re-sublimity -remix-')).toBeInTheDocument();
    const remixYtLink = within(resubCard).getByRole('link', {
      name: /YouTube Music.*Re-sublimity -remix-/i,
    });
    expect(remixYtLink).toHaveAttribute(
      'href',
      'https://music.youtube.com/watch?v=ReSubRmx001',
    );

    // 未特定候補セクションが表示され、YouTube 検索フォールバックリンクが付いていること
    const unmatchedSection = screen.getByTestId('unmatched-section');
    expect(
      within(unmatchedSection).getByText("幻のI've未登録ソング"),
    ).toBeInTheDocument();
    const unmatchedLink = within(unmatchedSection).getByRole('link', {
      name: /YouTube で検索/i,
    });
    expect(unmatchedLink.getAttribute('href')).toContain(
      'https://www.youtube.com/results?search_query=',
    );
    expect(unmatchedLink).toHaveAttribute('target', '_blank');
  });

  it('test_handles_clipboard_paste_and_permission_denied_fallback', async () => {
    const user = userEvent.setup();
    render(<App initialDb={seedDb} initialLocale="ja" />);

    const pasteButton = screen.getByRole('button', {
      name: /クリップボードから貼り付け/i,
    });

    // 権限拒否時: クラッシュせず手動貼り付けの案内を表示すること
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        readText: async () => {
          throw new DOMException('Permission denied', 'NotAllowedError');
        },
      },
    });
    await user.click(pasteButton);
    expect(
      screen.getByText(/クリップボードへのアクセスが許可されませんでした/),
    ).toBeInTheDocument();

    // 読み取り成功時: 即座にテキスト欄へ反映され楽曲カードが表示されること
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        readText: async () => 'Red fraction\nLight My Fire',
      },
    });
    await user.click(pasteButton);
    expect(screen.getByTestId('track-card-ive-mell-red-fraction')).toBeInTheDocument();
    expect(screen.getByTestId('track-card-kotoko-light-my-fire')).toBeInTheDocument();

    // サンプルデモボタンとクリアボタンのワンタップ動作も確認する
    const sampleButton = screen.getByRole('button', {
      name: /Xの雑ポスト（日本語6曲）/i,
    });
    await user.click(sampleButton);
    expect(
      screen.getByTestId('track-card-ive-kotoko-re-sublimity'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('track-card-ive-kotoko-oboetete-iiyo'),
    ).toBeInTheDocument();

    const clearButton = screen.getByRole('button', { name: /クリア/i });
    await user.click(clearButton);
    expect(
      screen.queryByTestId('track-card-ive-kotoko-re-sublimity'),
    ).not.toBeInTheDocument();
  });

  it('test_toggles_include_artist_in_fallback_search_for_tracks_and_unmatched', async () => {
    const user = userEvent.setup();
    render(<App initialDb={seedDb} initialLocale="ja" />);

    // デフォルトで「検索に歌手名を含める」スイッチが ON であること
    const includeArtistSwitch = screen.getByRole('switch', {
      name: /検索に歌手名を含める/i,
    });
    expect(includeArtistSwitch).toBeChecked();

    const textarea = screen.getByRole('textbox', {
      name: /曲リスト・Xの投稿を貼り付け/i,
    });
    await user.click(textarea);
    await user.paste(
      [
        '・さくらんぼキッス',
        '・涙の誓い',
        '・覚えてていいよ',
        '・未知のデモ曲',
      ].join('\n'),
    );

    // 1. ON（既定）: TrackCard の各フォールバック検索リンクが「歌手名 + 曲名」になっていること
    const sakuranboCard = screen.getByTestId('track-card-ive-kotoko-sakuranbo-kiss');
    const sakuranboYt = within(sakuranboCard).getByRole('link', {
      name: /YouTube で検索/i,
    });
    expect(sakuranboYt).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${encodeURIComponent('KOTOKO さくらんぼキッス 〜爆発だも〜ん〜')}`,
    );

    const namidaCard = screen.getByTestId('track-card-ive-kotoko-namida-no-chikai');
    const namidaYtm = within(namidaCard).getByRole('link', {
      name: /YouTube Music で検索/i,
    });
    const namidaSpotify = within(namidaCard).getByRole('link', {
      name: /Spotify で検索/i,
    });
    expect(namidaYtm).toHaveAttribute(
      'href',
      `https://music.youtube.com/search?q=${encodeURIComponent('KOTOKO 涙の誓い')}`,
    );
    expect(namidaSpotify).toHaveAttribute(
      'href',
      `https://open.spotify.com/search/${encodeURIComponent('KOTOKO 涙の誓い')}`,
    );

    const oboeteteCard = screen.getByTestId('track-card-ive-kotoko-oboetete-iiyo');
    const oboeteteYtm = within(oboeteteCard).getByRole('link', {
      name: /YouTube Music で検索/i,
    });
    expect(oboeteteYtm).toHaveAttribute(
      'href',
      `https://music.youtube.com/search?q=${encodeURIComponent('KOTOKO 覚えてていいよ')}`,
    );

    // 2. ON（既定）: UnmatchedSection に推定歌手バッジと3サービスの「歌手名 + 曲名」リンクが出ること
    const unmatchedSection = screen.getByTestId('unmatched-section');
    expect(within(unmatchedSection).getByText('推定歌手: KOTOKO')).toBeInTheDocument();

    const unmatchedYt = within(unmatchedSection).getByRole('link', {
      name: /YouTube で検索/i,
    });
    const unmatchedYtm = within(unmatchedSection).getByRole('link', {
      name: /YouTube Music で検索/i,
    });
    const unmatchedSpotify = within(unmatchedSection).getByRole('link', {
      name: /Spotify で検索/i,
    });
    const expectedArtistQuery = encodeURIComponent('KOTOKO 未知のデモ曲');
    expect(unmatchedYt).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${expectedArtistQuery}`,
    );
    expect(unmatchedYtm).toHaveAttribute(
      'href',
      `https://music.youtube.com/search?q=${expectedArtistQuery}`,
    );
    expect(unmatchedSpotify).toHaveAttribute(
      'href',
      `https://open.spotify.com/search/${expectedArtistQuery}`,
    );

    // 3. OFF へ切り替え: すべてのフォールバック URL が曲名のみ（歌手名なし）へ切り替わること
    await user.click(includeArtistSwitch);
    expect(includeArtistSwitch).not.toBeChecked();

    expect(sakuranboYt).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${encodeURIComponent('さくらんぼキッス 〜爆発だも〜ん〜')}`,
    );
    expect(namidaYtm).toHaveAttribute(
      'href',
      `https://music.youtube.com/search?q=${encodeURIComponent('涙の誓い')}`,
    );
    expect(namidaSpotify).toHaveAttribute(
      'href',
      `https://open.spotify.com/search/${encodeURIComponent('涙の誓い')}`,
    );
    expect(oboeteteYtm).toHaveAttribute(
      'href',
      `https://music.youtube.com/search?q=${encodeURIComponent('覚えてていいよ')}`,
    );

    const expectedTitleOnlyQuery = encodeURIComponent('未知のデモ曲');
    expect(unmatchedYt).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${expectedTitleOnlyQuery}`,
    );
    expect(unmatchedYtm).toHaveAttribute(
      'href',
      `https://music.youtube.com/search?q=${expectedTitleOnlyQuery}`,
    );
    expect(unmatchedSpotify).toHaveAttribute(
      'href',
      `https://open.spotify.com/search/${expectedTitleOnlyQuery}`,
    );

    // 4. 英語 UI 切替でトグルラベル・推定歌手バッジ・未特定検索ボタンが英語化されること
    const enButton = screen.getByRole('button', { name: 'EN' });
    await user.click(enButton);
    expect(
      screen.getByRole('switch', { name: /Include artist in search/i }),
    ).toBeInTheDocument();
    expect(
      within(unmatchedSection).getByText('Detected artist: KOTOKO'),
    ).toBeInTheDocument();
    expect(
      within(unmatchedSection).getByRole('link', { name: /Search YouTube Music/i }),
    ).toBeInTheDocument();
    expect(
      within(unmatchedSection).getByRole('link', { name: /Search Spotify/i }),
    ).toBeInTheDocument();

    // 5. 複数アーティスト混在ペーストではトグル ON でも推定歌手バッジが出ず、曲名のみで検索されること
    await user.click(
      screen.getByRole('switch', { name: /Include artist in search/i }),
    );
    await user.click(screen.getByRole('button', { name: /Clear/i }));
    await user.click(
      screen.getByRole('textbox', { name: /Paste song list or X post/i }),
    );
    await user.paste('・Re-sublimity\n・緋色の空\n・未知のデモ曲');

    const multiUnmatched = screen.getByTestId('unmatched-section');
    expect(
      within(multiUnmatched).queryByText(/Detected artist:/i),
    ).not.toBeInTheDocument();
    expect(
      within(multiUnmatched).getByRole('link', { name: /Search YouTube \(/i }),
    ).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${expectedTitleOnlyQuery}`,
    );
  });

  it('test_renders_dedicated_regular_youtube_search_link_on_all_track_cards_and_respects_artist_toggle', async () => {
    const user = userEvent.setup();
    render(<App initialDb={seedDb} initialLocale="ja" />);

    const textarea = screen.getByRole('textbox', {
      name: /曲リスト・Xの投稿を貼り付け/i,
    });
    await user.click(textarea);
    await user.paste(
      [
        '・Re-sublimity',
        '・Shooting Star',
        '・SEED / 川田まみ',
        '・さくらんぼキッス',
        '・覚えてていいよ',
      ].join('\n'),
    );

    const getRegularYoutubeLinks = (
      card: HTMLElement,
      { excludeAlternatives = false }: { excludeAlternatives?: boolean } = {},
    ) =>
      within(card)
        .getAllByRole('link')
        .filter((link) => {
          if (excludeAlternatives && link.closest('details')) {
            return false;
          }
          return (link.getAttribute('href') ?? '').startsWith(
            'https://www.youtube.com/results?search_query=',
          );
        });

    // 1a. 両方 available（Re-sublimity・別バージョンあり）: 本体・別候補それぞれに通常版 YouTube 検索が 1 件ずつ常設されること
    const resubCard = screen.getByTestId('track-card-ive-kotoko-re-sublimity');
    expect(
      within(resubCard).getByRole('link', { name: 'YouTube Music (Re-sublimity)' }),
    ).toHaveAttribute('href', 'https://music.youtube.com/watch?v=ReSubSeed01');
    const resubMainRegularYtLinks = getRegularYoutubeLinks(resubCard, {
      excludeAlternatives: true,
    });
    expect(resubMainRegularYtLinks).toHaveLength(1);
    const resubRegularYt = within(resubCard).getByRole('link', {
      name: 'YouTube で検索 (通常版 YouTube / Re-sublimity)',
    });
    expect(resubRegularYt).toBe(resubMainRegularYtLinks[0]);
    expect(resubRegularYt).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${encodeURIComponent('KOTOKO Re-sublimity')}`,
    );
    expect(resubRegularYt).toHaveAttribute('target', '_blank');
    expect(resubRegularYt).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(resubRegularYt).toHaveAttribute('rel', expect.stringContaining('noreferrer'));

    const resubRemixRegularYt = within(resubCard).getByRole('link', {
      name: 'YouTube で検索 (通常版 YouTube / Re-sublimity -remix-)',
    });
    expect(resubRemixRegularYt).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${encodeURIComponent('KOTOKO Re-sublimity -remix-')}`,
    );

    // 1b. 両方 available（Shooting Star・単独カード）: YouTube Music 直リンクとは別に通常版 YouTube 検索リンクが 1 件常設されること
    const shootingCard = screen.getByTestId('track-card-ive-kotoko-shooting-star');
    expect(
      within(shootingCard).getByRole('link', {
        name: 'YouTube Music (Shooting Star)',
      }),
    ).toHaveAttribute('href', 'https://music.youtube.com/watch?v=ShootStr003');
    const shootingRegularYtLinks = getRegularYoutubeLinks(shootingCard);
    expect(shootingRegularYtLinks).toHaveLength(1);
    const shootingRegularYt = within(shootingCard).getByRole('link', {
      name: /YouTube で検索/i,
    });
    expect(shootingRegularYt).toBe(shootingRegularYtLinks[0]);
    expect(shootingRegularYt).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${encodeURIComponent('KOTOKO Shooting Star')}`,
    );

    // 2. 両方 unverified（SEED）: YT Music / Spotify 検索とは別に通常版 YouTube 検索リンクが 1 件出ること
    const seedCard = screen.getByTestId('track-card-ive-kawada-seed');
    expect(
      within(seedCard).getByRole('link', { name: /YouTube Music で検索/i }),
    ).toHaveAttribute(
      'href',
      `https://music.youtube.com/search?q=${encodeURIComponent('川田まみ SEED')}`,
    );
    const seedRegularYtLinks = getRegularYoutubeLinks(seedCard);
    expect(seedRegularYtLinks).toHaveLength(1);
    const seedRegularYt = within(seedCard).getByRole('link', {
      name: /YouTube で検索/i,
    });
    expect(seedRegularYt).toBe(seedRegularYtLinks[0]);
    expect(seedRegularYt).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${encodeURIComponent('川田まみ SEED')}`,
    );

    // 3. 両方 unreleased（さくらんぼキッス）: 通常版 YouTube 検索リンクが重複せず 1 件だけ表示されること
    const sakuranboCard = screen.getByTestId('track-card-ive-kotoko-sakuranbo-kiss');
    const sakuranboRegularYtLinks = getRegularYoutubeLinks(sakuranboCard);
    expect(sakuranboRegularYtLinks).toHaveLength(1);
    const sakuranboRegularYt = within(sakuranboCard).getByRole('link', {
      name: /YouTube で検索/i,
    });
    expect(sakuranboRegularYt).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${encodeURIComponent('KOTOKO さくらんぼキッス 〜爆発だも〜ん〜')}`,
    );

    // 4. 片方のみ配信（覚えてていいよ）: Spotify 直リンク・YT Music 検索に加えて通常版 YouTube 検索が 1 件出ること
    const oboeteteCard = screen.getByTestId('track-card-ive-kotoko-oboetete-iiyo');
    const oboeteteRegularYtLinks = getRegularYoutubeLinks(oboeteteCard);
    expect(oboeteteRegularYtLinks).toHaveLength(1);
    const oboeteteRegularYt = within(oboeteteCard).getByRole('link', {
      name: /YouTube で検索/i,
    });
    expect(oboeteteRegularYt).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${encodeURIComponent('KOTOKO 覚えてていいよ')}`,
    );

    // 5. 「検索に歌手名を含める」を OFF にすると、available / unverified / unreleased / 混在のすべてが曲名のみに切り替わること
    const includeArtistSwitch = screen.getByRole('switch', {
      name: /検索に歌手名を含める/i,
    });
    await user.click(includeArtistSwitch);
    expect(includeArtistSwitch).not.toBeChecked();

    expect(resubRegularYt).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${encodeURIComponent('Re-sublimity')}`,
    );
    expect(resubRemixRegularYt).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${encodeURIComponent('Re-sublimity -remix-')}`,
    );
    expect(shootingRegularYt).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${encodeURIComponent('Shooting Star')}`,
    );
    expect(seedRegularYt).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${encodeURIComponent('SEED')}`,
    );
    expect(sakuranboRegularYt).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${encodeURIComponent('さくらんぼキッス 〜爆発だも〜ん〜')}`,
    );
    expect(oboeteteRegularYt).toHaveAttribute(
      'href',
      `https://www.youtube.com/results?search_query=${encodeURIComponent('覚えてていいよ')}`,
    );

    // 6. 英語 UI 切替時に YouTube Music と明確に区別できる「Search on YouTube」ラベルになること
    await user.click(screen.getByRole('button', { name: 'EN' }));
    expect(
      within(resubCard).getByRole('link', {
        name: 'Search on YouTube (Regular YouTube / Re-sublimity)',
      }),
    ).toBeInTheDocument();
    expect(
      within(shootingCard).getByRole('link', { name: /Search on YouTube/i }),
    ).toBeInTheDocument();
    expect(
      within(seedCard).getByRole('link', { name: /Search on YouTube/i }),
    ).toBeInTheDocument();
    expect(
      within(seedCard).getByRole('link', { name: /Search YouTube Music/i }),
    ).toBeInTheDocument();
    expect(
      within(sakuranboCard).getByRole('link', { name: /Search on YouTube/i }),
    ).toBeInTheDocument();
  });

  it('test_mixed_unreleased_cards_render_single_regular_youtube_search_link_without_duplicates', async () => {
    const user = userEvent.setup();
    const mixedDb: TrackDatabase = {
      version: 1,
      generatedAt: '2026-12-23T00:00:00.000Z',
      tracks: [
        {
          id: 'test-ytm-avail-sp-unrel',
          title: 'Alpha Song',
          titleNorm: 'alpha song',
          titleKana: 'あるふぁそんぐ',
          titleRomaji: 'alpha song',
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
            spotify: 'unreleased',
            youtubeMusic: 'available',
          },
          links: {
            youtubeMusic: {
              url: 'https://music.youtube.com/watch?v=AlphaYtm001',
              id: 'AlphaYtm001',
              verified: true,
            },
          },
        },
        {
          id: 'test-sp-avail-ytm-unrel',
          title: 'Beta Song',
          titleNorm: 'beta song',
          titleKana: 'べーたそんぐ',
          titleRomaji: 'beta song',
          aliases: [],
          artists: ['MELL'],
          artistRomaji: ['MELL'],
          composers: ['高瀬一矢'],
          arrangers: ['高瀬一矢'],
          tieUp: null,
          albums: [],
          versionType: 'original',
          parentId: null,
          availability: {
            spotify: 'available',
            youtubeMusic: 'unreleased',
          },
          links: {
            spotify: {
              url: 'https://open.spotify.com/track/BetaSpotify00000000001',
              id: 'BetaSpotify00000000001',
              verified: true,
            },
          },
        },
        {
          id: 'test-ytm-unrel-sp-unver',
          title: 'Gamma Song',
          titleNorm: 'gamma song',
          titleKana: 'がんまそんぐ',
          titleRomaji: 'gamma song',
          aliases: [],
          artists: ['川田まみ'],
          artistRomaji: ['Mami Kawada'],
          composers: ['中沢伴行'],
          arrangers: ['中沢伴行'],
          tieUp: null,
          albums: [],
          versionType: 'original',
          parentId: null,
          availability: {
            spotify: 'unverified',
            youtubeMusic: 'unreleased',
          },
          links: {},
        },
        {
          id: 'test-ytm-unver-sp-unrel',
          title: 'Delta Song',
          titleNorm: 'delta song',
          titleKana: 'でるたそんぐ',
          titleRomaji: 'delta song',
          aliases: [],
          artists: ['島みやえい子'],
          artistRomaji: ['Eiko Shimamiya'],
          composers: ['高瀬一矢'],
          arrangers: ['高瀬一矢'],
          tieUp: null,
          albums: [],
          versionType: 'original',
          parentId: null,
          availability: {
            spotify: 'unreleased',
            youtubeMusic: 'unverified',
          },
          links: {},
        },
      ],
    };

    render(<App initialDb={mixedDb} initialLocale="ja" />);

    const textarea = screen.getByRole('textbox', {
      name: /曲リスト・Xの投稿を貼り付け/i,
    });
    await user.click(textarea);
    await user.paste('Alpha Song\nBeta Song\nGamma Song\nDelta Song');

    const cases = [
      { id: 'test-ytm-avail-sp-unrel', query: 'KOTOKO Alpha Song' },
      { id: 'test-sp-avail-ytm-unrel', query: 'MELL Beta Song' },
      { id: 'test-ytm-unrel-sp-unver', query: '川田まみ Gamma Song' },
      { id: 'test-ytm-unver-sp-unrel', query: '島みやえい子 Delta Song' },
    ];

    for (const testCase of cases) {
      const card = screen.getByTestId(`track-card-${testCase.id}`);
      const regularYtLinks = within(card)
        .getAllByRole('link')
        .filter((link) =>
          (link.getAttribute('href') ?? '').startsWith(
            'https://www.youtube.com/results?search_query=',
          ),
        );
      expect(regularYtLinks).toHaveLength(1);
      expect(regularYtLinks[0]).toHaveAttribute(
        'href',
        `https://www.youtube.com/results?search_query=${encodeURIComponent(testCase.query)}`,
      );
    }
  });

  it('test_marks_tracks_read_on_link_click_persists_to_localStorage_and_restores_on_remount', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<App initialDb={seedDb} initialLocale="ja" />);

    const textarea = screen.getByRole('textbox', {
      name: /曲リスト・Xの投稿を貼り付け/i,
    });
    await user.click(textarea);
    await user.paste('・Re-sublimity\n・Shooting Star\n・さくらんぼキッス');

    // 初期状態では既読 0 件のためリセットボタンは非表示
    expect(
      screen.queryByRole('button', { name: '既読をリセット' }),
    ).not.toBeInTheDocument();

    // 1. YouTube Music リンククリックで Re-sublimity が自動既読化されること
    const resubCard = screen.getByTestId('track-card-ive-kotoko-re-sublimity');
    expect(resubCard).toHaveAttribute('data-read', 'false');
    const resubYtmLink = within(resubCard).getByRole('link', {
      name: 'YouTube Music (Re-sublimity)',
    });
    await user.click(resubYtmLink);

    expect(resubCard).toHaveAttribute('data-read', 'true');
    expect(resubCard).toHaveClass('ive-panel-read');
    const resubReadToggle = within(resubCard).getByRole('button', {
      name: /✓ 既読.*Re-sublimity/,
    });
    expect(resubReadToggle).toHaveAttribute('aria-pressed', 'true');
    // 既読後もリンクは引き続きクリック可能であること
    expect(resubYtmLink).toHaveAttribute(
      'href',
      'https://music.youtube.com/watch?v=ReSubSeed01',
    );

    // 2. Spotify リンクの中クリック（auxclick button === 1）で Shooting Star が自動既読化されること
    const shootingCard = screen.getByTestId(
      'track-card-ive-kotoko-shooting-star',
    );
    const shootingSpotify = within(shootingCard).getByRole('link', {
      name: 'Spotify (Shooting Star)',
    });
    fireEvent(
      shootingSpotify,
      new MouseEvent('auxclick', { bubbles: true, button: 1 }),
    );
    expect(shootingCard).toHaveAttribute('data-read', 'true');

    // 3. 通常版 YouTube 検索リンククリックで さくらんぼキッス が自動既読化されること
    const sakuranboCard = screen.getByTestId(
      'track-card-ive-kotoko-sakuranbo-kiss',
    );
    const sakuranboYt = within(sakuranboCard).getByRole('link', {
      name: /YouTube で検索/i,
    });
    await user.click(sakuranboYt);
    expect(sakuranboCard).toHaveAttribute('data-read', 'true');

    // localStorage とサマリー表示に 3 件が反映されていること
    expect(screen.getByTestId('read-count-badge')).toHaveTextContent('既読 3 件');
    const stored = JSON.parse(
      window.localStorage.getItem(READ_TRACKS_STORAGE_KEY) ?? '[]',
    ) as string[];
    expect(stored).toEqual(
      expect.arrayContaining([
        'ive-kotoko-re-sublimity',
        'ive-kotoko-shooting-star',
        'ive-kotoko-sakuranbo-kiss',
      ]),
    );

    // 4. アンマウント→再マウント（ページリロード相当）でも既読状態が復元されること
    unmount();
    render(<App initialDb={seedDb} initialLocale="ja" />);

    // 入力前でも保存済みの既読件数とリセットボタンが確認できること
    expect(screen.getByTestId('read-count-badge')).toHaveTextContent('既読 3 件');

    const reloadedTextarea = screen.getByRole('textbox', {
      name: /曲リスト・Xの投稿を貼り付け/i,
    });
    await user.click(reloadedTextarea);
    await user.paste('・Re-sublimity\n・緋色の空');

    const restoredResub = screen.getByTestId(
      'track-card-ive-kotoko-re-sublimity',
    );
    const unreadHishoku = screen.getByTestId(
      'track-card-ive-kawada-hishoku-no-sora',
    );
    expect(restoredResub).toHaveAttribute('data-read', 'true');
    expect(
      within(restoredResub).getByRole('button', { name: /✓ 既読/ }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(unreadHishoku).toHaveAttribute('data-read', 'false');
  });

  it('test_toggles_individual_read_state_marks_unmatched_and_resets_all_with_i18n', async () => {
    const user = userEvent.setup();
    render(<App initialDb={seedDb} initialLocale="ja" />);

    const textarea = screen.getByRole('textbox', {
      name: /曲リスト・Xの投稿を貼り付け/i,
    });
    await user.click(textarea);
    await user.paste('・Re-sublimity\n・幻のI\'ve未登録ソング');

    const resubCard = screen.getByTestId('track-card-ive-kotoko-re-sublimity');

    // 手動トグルで未読→既読→未読に切り替えられ、localStorage も更新されること
    const unreadToggle = within(resubCard).getByRole('button', {
      name: /既読にする.*Re-sublimity/,
    });
    expect(unreadToggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(unreadToggle);
    expect(resubCard).toHaveAttribute('data-read', 'true');
    expect(
      JSON.parse(window.localStorage.getItem(READ_TRACKS_STORAGE_KEY) ?? '[]'),
    ).toEqual(['ive-kotoko-re-sublimity']);

    const readToggle = within(resubCard).getByRole('button', {
      name: /✓ 既読.*Re-sublimity/,
    });
    await user.click(readToggle);
    expect(resubCard).toHaveAttribute('data-read', 'false');
    expect(window.localStorage.getItem(READ_TRACKS_STORAGE_KEY)).toBeNull();

    // 再び既読化し、さらに UnmatchedSection のリンククリックで未特定候補も既読化されること
    await user.click(
      within(resubCard).getByRole('link', { name: 'Spotify (Re-sublimity)' }),
    );
    const unmatchedSection = screen.getByTestId('unmatched-section');
    const unmatchedYtLink = within(unmatchedSection).getByRole('link', {
      name: /YouTube で検索/i,
    });
    await user.click(unmatchedYtLink);

    const unmatchedToggle = within(unmatchedSection).getByRole('button', {
      name: /✓ 既読.*幻のI've未登録ソング/,
    });
    expect(unmatchedToggle).toHaveAttribute('aria-pressed', 'true');
    expect(unmatchedToggle.closest('li')).toHaveAttribute('data-read', 'true');
    expect(screen.getByTestId('read-count-badge')).toHaveTextContent('既読 2 件');
    expect(
      JSON.parse(window.localStorage.getItem(READ_TRACKS_STORAGE_KEY) ?? '[]'),
    ).toEqual(
      expect.arrayContaining([
        'ive-kotoko-re-sublimity',
        buildUnmatchedReadKey("幻のI've未登録ソング"),
      ]),
    );

    // 英語 UI に切り替えると既読バッジ・件数・リセットボタンが英語化されること
    await user.click(screen.getByRole('button', { name: 'EN' }));
    expect(screen.getByTestId('read-count-badge')).toHaveTextContent(
      '2 checked',
    );
    expect(
      within(resubCard).getByRole('button', { name: /✓ Checked.*Re-sublimity/ }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      within(unmatchedSection).getByRole('button', {
        name: /✓ Checked.*幻のI've未登録ソング/,
      }),
    ).toHaveAttribute('aria-pressed', 'true');

    const resetButton = screen.getByRole('button', { name: 'Reset checked' });
    await user.click(resetButton);

    // 一括リセットで楽曲カード・未特定候補・localStorage がすべて未読に戻ること
    expect(resubCard).toHaveAttribute('data-read', 'false');
    expect(
      within(resubCard).getByRole('button', {
        name: /Mark checked.*Re-sublimity/,
      }),
    ).toHaveAttribute('aria-pressed', 'false');
    expect(
      within(unmatchedSection).getByRole('button', {
        name: /Mark checked.*幻のI've未登録ソング/,
      }),
    ).toHaveAttribute('aria-pressed', 'false');
    expect(
      screen.queryByRole('button', { name: 'Reset checked' }),
    ).not.toBeInTheDocument();
    expect(window.localStorage.getItem(READ_TRACKS_STORAGE_KEY)).toBeNull();
  });
});
