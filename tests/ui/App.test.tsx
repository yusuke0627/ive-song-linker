import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../src/App';
import { SAMPLE_PRESETS } from '../../src/data/samples';
import { parseAndMatchTracks } from '../../src/engine/matcher';
import { detectInitialLocale } from '../../src/i18n/messages';
import type { TrackDatabase } from '../../src/types/track';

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

  it('test_masks_r18_tieup_by_default_and_reveals_on_tap_or_global_toggle', async () => {
    const user = userEvent.setup();
    render(<App initialDb={seedDb} initialLocale="ja" />);

    const textarea = screen.getByRole('textbox', {
      name: /曲リスト・Xの投稿を貼り付け/i,
    });
    await user.click(textarea);
    await user.paste('さくらんぼキッス\n涙の誓い');

    // Review Focus #4: 初期表示では R-18 タイアップ作品名が一切プレーンテキストとして露出しないこと
    const sakuranboTitle = 'カラフルキッス 〜12コの胸キュン!〜';
    const namidaTitle = 'とらいあんぐるハート3 〜Sweet Songs Forever〜';
    expect(screen.queryByText(sakuranboTitle)).not.toBeInTheDocument();
    expect(screen.queryByText(namidaTitle)).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain('カラフルキッス');
    expect(document.body.innerHTML).not.toContain('とらいあんぐるハート3');

    // カード単位のタップで該当カードのみ R-18 作品名が表示されること
    const sakuranboCard = screen.getByTestId('track-card-ive-kotoko-sakuranbo-kiss');
    const revealButton = within(sakuranboCard).getByRole('button', {
      name: /R-18 PCゲーム（タップで表示）/i,
    });
    await user.click(revealButton);

    expect(within(sakuranboCard).getByText(sakuranboTitle)).toBeInTheDocument();
    // もう片方のカードはまだ伏せられたままであること
    expect(screen.queryByText(namidaTitle)).not.toBeInTheDocument();

    // ヘッダーの全体 R-18 トグルを ON にするとすべての R-18 作品名が表示されること
    const globalR18Switch = screen.getByRole('switch', {
      name: /R-18 作品名を表示/i,
    });
    expect(globalR18Switch).not.toBeChecked();
    await user.click(globalR18Switch);

    expect(globalR18Switch).toBeChecked();
    expect(screen.getByText(namidaTitle)).toBeInTheDocument();

    // 全体トグルを OFF に戻すと、個別未展開カードは再び伏せ表示に戻ること
    await user.click(globalR18Switch);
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
});
