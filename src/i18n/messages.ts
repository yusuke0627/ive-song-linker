import type { MatchReason } from '../engine/matcher';
import type { TieUpCategory, TrackVersionType } from '../types/track';

/** 対応する UI 言語ロケール */
export type Locale = 'ja' | 'en';

/** UI 表示用の多言語メッセージ定義 */
export interface Messages {
  appTitle: string;
  appSubtitle: string;
  header: {
    languageGroupLabel: string;
    includeArtistToggleLabel: string;
    includeArtistToggleHint: string;
    r18ToggleLabel: string;
    r18ToggleHint: string;
  };
  input: {
    label: string;
    hint: string;
    placeholder: string;
    pasteFromClipboard: string;
    clear: string;
    sampleSectionLabel: string;
    clipboardUnavailable: string;
    clipboardDenied: string;
    clipboardEmpty: string;
    clipboardPasted: string;
  };
  share: {
    copyLink: string;
    nativeShare: string;
    privacyNote: string;
    copied: string;
    exceedsXLimit: string;
    copyFailed: string;
    shareFailed: string;
    manualCopyLabel: string;
    createUnsupported: string;
    loadInvalid: string;
    loadUnsupported: string;
  };
  status: {
    loadingDb: string;
    loadErrorTitle: string;
    loadErrorBody: string;
    retryButton: string;
    catalogCount: (count: number) => string;
    summaryMatched: (count: number) => string;
    summaryUnmatched: (count: number) => string;
    summaryRead: (count: number) => string;
    resetReadButton: string;
    resetReadHint: string;
    elapsedMs: (ms: number) => string;
  };
  emptyState: {
    title: string;
    subtitle: string;
    steps: readonly [string, string, string];
    multilingualNote: string;
  };
  noMatch: {
    title: string;
    body: string;
  };
  track: {
    matchedListHeading: string;
    matchedSnippet: (snippet: string) => string;
    matchReasons: Record<MatchReason, string>;
    versionTypes: Record<TrackVersionType, string>;
    tieUpCategories: Record<TieUpCategory, string>;
    r18Badge: string;
    r18MaskedButton: (category: TieUpCategory) => string;
    r18HideButton: string;
    albumLabel: string;
    unreleasedBadge: string;
    unreleasedNote: string;
    unverifiedBadge: string;
    unverifiedNote: string;
    platformUnreleasedBadge: (platform: string) => string;
    platformUnverifiedBadge: (platform: string) => string;
    openYoutubeMusic: string;
    openSpotify: string;
    searchYoutube: string;
    searchYoutubeHint: string;
    searchYoutubeAriaContext: string;
    searchYoutubeMusic: string;
    searchSpotify: string;
    alternativesSummary: (count: number) => string;
    directLinkTag: string;
    readBadge: string;
    unreadAction: string;
    markReadHint: string;
    markUnreadHint: string;
  };
  unmatched: {
    heading: string;
    description: string;
    resolvedArtistBadge: (artist: string) => string;
    searchYoutube: string;
    searchYoutubeMusic: string;
    searchSpotify: string;
  };
  footer: {
    attributionPrefix: string;
    wikipediaCredit: string;
    musicBrainzCredit: string;
    vndbCredit: string;
    attributionSuffix: string;
    disclaimer: string;
  };
}

/**
 * ブラウザ言語設定から初期ロケール（ja / en）を自動判定する。
 * 日本語環境なら `ja`、その他の明示的な言語設定なら `en`、判定不能時は `ja` を返す。
 */
export function detectInitialLocale(
  navigatorLanguage?: string | readonly string[],
): Locale {
  const candidates: string[] = [];

  if (typeof navigatorLanguage === 'string') {
    candidates.push(navigatorLanguage);
  } else if (Array.isArray(navigatorLanguage)) {
    candidates.push(...navigatorLanguage);
  } else if (typeof navigator !== 'undefined') {
    if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
      candidates.push(...navigator.languages);
    } else if (typeof navigator.language === 'string') {
      candidates.push(navigator.language);
    }
  }

  const primary = candidates
    .map((lang) => lang.trim().toLowerCase())
    .find((lang) => lang.length > 0);

  if (!primary) {
    return 'ja';
  }

  return primary.startsWith('ja') ? 'ja' : 'en';
}

/** 日本語・英語メッセージカタログ */
export const MESSAGES: Record<Locale, Messages> = {
  ja: {
    appTitle: "I've Song Linker",
    appSubtitle:
      "I've サウンド＆KOTOKO 楽曲を雑コピペから瞬時に仕分け、サブスク直リンクへ誘導",
    header: {
      languageGroupLabel: '表示言語切替',
      includeArtistToggleLabel: '検索に歌手名を含める',
      includeArtistToggleHint: 'YouTube 検索や未確認曲の検索を「歌手名 + 曲名」にします',
      r18ToggleLabel: 'R-18 作品名を表示',
      r18ToggleHint: 'OFF の間は R-18 タイアップ作品名を伏せて表示します',
    },
    input: {
      label: '曲リスト・Xの投稿を貼り付け',
      hint: '曲名の一部・略称・感想文・絵文字・ハッシュタグが混ざったままでもそのまま仕分けできます（日/英/ローマ字対応）。',
      placeholder:
        '例:\n・リサブリ（イントロで鳥肌）\n- Shooting Star / KOTOKO\n「緋色の空」と Red fraction も最高！',
      pasteFromClipboard: 'クリップボードから貼り付け',
      clear: 'クリア',
      sampleSectionLabel: 'サンプルで試す（全年齢曲のみ）',
      clipboardUnavailable:
        'このブラウザではクリップボード自動読み取りが利用できません。下の入力欄を長押し（または Ctrl+V / ⌘V）して貼り付けてください。',
      clipboardDenied:
        'クリップボードへのアクセスが許可されませんでした。下の入力欄を長押し（または Ctrl+V / ⌘V）して直接貼り付けてください。',
      clipboardEmpty: 'クリップボードにテキストが見つかりませんでした。',
      clipboardPasted: 'クリップボードから貼り付けました。',
    },
    share: {
      copyLink: '共有リンクをコピー',
      nativeShare: '共有',
      privacyNote: 'リンクには入力したテキストがそのまま含まれます。',
      copied: '共有リンクをコピーしました。',
      exceedsXLimit:
        'リンクが 4,096 文字を超えているため、X ではリンクとして認識されません。',
      copyFailed:
        '自動でコピーできませんでした。下のリンクを長押し（または選択）してコピーしてください。',
      shareFailed:
        '共有できませんでした。下のリンクを長押し（または選択）してコピーしてください。',
      manualCopyLabel: '共有リンク（手動コピー用）',
      createUnsupported: 'このブラウザでは共有リンクを作れません。',
      loadInvalid:
        '共有リンクを読み込めませんでした。リンクが途中で切れていないかご確認ください。',
      loadUnsupported:
        'このブラウザでは共有リンクを開けません。最新のブラウザで開き直してください。',
    },
    status: {
      loadingDb: '楽曲データベースを読み込み中…',
      loadErrorTitle: '楽曲データベースの読み込みに失敗しました',
      loadErrorBody:
        'ネットワーク環境をご確認のうえ、再読み込みをお試しください。',
      retryButton: '再読み込み',
      catalogCount: (count) => `収録DB: ${count.toLocaleString()} 曲`,
      summaryMatched: (count) => `${count} 曲を特定`,
      summaryUnmatched: (count) => `未特定 ${count} 件`,
      summaryRead: (count) => `既読 ${count} 件`,
      resetReadButton: '既読をリセット',
      resetReadHint: 'ブラウザに保存されている既読マークをすべて解除します',
      elapsedMs: (ms) => `${Math.max(1, Math.round(ms))} ms`,
    },
    emptyState: {
      title: 'X のおすすめ曲ポストをそのまま貼り付けてみよう',
      subtitle:
        '5〜6 曲が混ざった投稿でも、1 曲ずつ自動で仕分けて YouTube Music / Spotify の直リンクや未配信情報を一覧表示します。',
      steps: [
        'X などの紹介テキストをそのままコピー＆貼り付け',
        'ブラウザ内で瞬時に曲名・略称・タイアップを仕分け',
        '配信曲は直リンクへ、未配信曲は収録CD＆検索リンクへ誘導',
      ],
      multilingualNote:
        'UI の言語設定に関わらず、日本語・英語・ローマ字の曲名をすべて認識します。',
    },
    noMatch: {
      title: '一致する I\'ve / KOTOKO 楽曲が見つかりませんでした',
      body: '正式曲名の一部、略称（例: リサブリ）、またはタイアップ作品名を含めてお試しください。',
    },
    track: {
      matchedListHeading: '仕分け結果',
      matchedSnippet: (snippet) => `一致: 「${snippet}」`,
      matchReasons: {
        exact: '完全一致',
        alias: '別名・略称',
        substring: '部分一致',
        fuzzy: 'あいまい一致',
        tieUp: 'タイアップ',
      },
      versionTypes: {
        original: '原曲',
        remix: 'リミックス',
        short: 'ショート',
        acoustic: 'アコースティック',
        cover: 'カバー',
      },
      tieUpCategories: {
        anime: 'アニメ',
        'pc-game': 'PCゲーム',
        game: 'ゲーム',
        movie: '劇場版',
        ova: 'OVA',
        other: 'タイアップ',
      },
      r18Badge: 'R-18',
      r18MaskedButton: (category) =>
        category === 'pc-game'
          ? 'R-18 PCゲーム（タップで表示）'
          : 'R-18 作品（タップで表示）',
      r18HideButton: '伏せる',
      albumLabel: '代表収録',
      unreleasedBadge: 'サブスク未配信',
      unreleasedNote:
        '現在サブスク未配信が確認されている楽曲です。収録CDや YouTube 検索をご活用ください。',
      unverifiedBadge: '配信未確認',
      unverifiedNote:
        '自動照合が未確認のため、誤リンク防止として各サービスの検索リンクを表示しています。',
      platformUnreleasedBadge: (platform) => `${platform}: 未配信`,
      platformUnverifiedBadge: (platform) => `${platform}: 配信未確認`,
      openYoutubeMusic: 'YouTube Music',
      openSpotify: 'Spotify',
      searchYoutube: 'YouTube で検索',
      searchYoutubeHint: '通常版 YouTube で検索（公式 MV・ライブ映像など）',
      searchYoutubeAriaContext: '通常版 YouTube',
      searchYoutubeMusic: 'YouTube Music で検索',
      searchSpotify: 'Spotify で検索',
      alternativesSummary: (count) => `他の候補・別バージョン (${count}件)`,
      directLinkTag: '直リンク',
      readBadge: '✓ 既読',
      unreadAction: '既読にする',
      markReadHint: 'クリックして既読にする',
      markUnreadHint: 'クリックして未読に戻す',
    },
    unmatched: {
      heading: '特定できなかった候補',
      description:
        'データベースに一致しなかった語句です。YouTube / YouTube Music / Spotify でそのまま検索できます。',
      resolvedArtistBadge: (artist) => `推定歌手: ${artist}`,
      searchYoutube: 'YouTube で検索',
      searchYoutubeMusic: 'YouTube Music で検索',
      searchSpotify: 'Spotify で検索',
    },
    footer: {
      attributionPrefix: '楽曲・タイアップメタデータの一部は ',
      wikipediaCredit: '日本語 Wikipedia（CC BY-SA 4.0）',
      musicBrainzCredit: 'MusicBrainz',
      vndbCredit: 'VNDB',
      attributionSuffix: ' の公開データをもとに構築しています。',
      disclaimer:
        '本ツールは非公式のファン向けリンク支援アプリであり、音声ファイルの配信や歌詞の掲載は行っていません。',
    },
  },
  en: {
    appTitle: "I've Song Linker",
    appSubtitle:
      "Instantly split messy I've Sound & KOTOKO song posts into direct streaming links",
    header: {
      languageGroupLabel: 'Display language',
      includeArtistToggleLabel: 'Include artist in search',
      includeArtistToggleHint:
        'Uses "Artist + Title" for YouTube and fallback search links when artist is known',
      r18ToggleLabel: 'Show R-18 titles',
      r18ToggleHint: 'Masks adult (R-18) game tie-up titles while OFF',
    },
    input: {
      label: 'Paste song list or X post',
      hint: 'Handles bullet points, quotes, commentary, hashtags, aliases, and Japanese/English/Romaji titles.',
      placeholder:
        'Example:\n- Re-sublimity (legendary intro)\n- Shooting Star / KOTOKO\nAlso love Hishoku no Sora & Red fraction!',
      pasteFromClipboard: 'Paste from clipboard',
      clear: 'Clear',
      sampleSectionLabel: 'Try a sample (All-ages only)',
      clipboardUnavailable:
        'Automatic clipboard reading is unavailable in this browser. Long-press the box below (or press Ctrl+V / ⌘V) to paste.',
      clipboardDenied:
        'Clipboard access was blocked. Long-press the input box below (or press Ctrl+V / ⌘V) to paste directly.',
      clipboardEmpty: 'Your clipboard appears to be empty.',
      clipboardPasted: 'Pasted from clipboard.',
    },
    share: {
      copyLink: 'Copy share link',
      nativeShare: 'Share',
      privacyNote: 'The link contains your pasted text as-is.',
      copied: 'Share link copied.',
      exceedsXLimit:
        "This link is longer than 4,096 characters, so X won't recognize it as a link.",
      copyFailed:
        "Couldn't copy automatically. Long-press (or select) the link below to copy it.",
      shareFailed:
        "Couldn't open the share menu. Long-press (or select) the link below to copy it.",
      manualCopyLabel: 'Share link (copy manually)',
      createUnsupported: "This browser can't create share links.",
      loadInvalid:
        "Couldn't load the shared link. Please check that the link wasn't cut off.",
      loadUnsupported:
        "This browser can't open share links. Please reopen it in an up-to-date browser.",
    },
    status: {
      loadingDb: 'Loading track database…',
      loadErrorTitle: 'Failed to load track database',
      loadErrorBody:
        'Please check your connection and try reloading the catalog.',
      retryButton: 'Retry',
      catalogCount: (count) => `Catalog: ${count.toLocaleString()} tracks`,
      summaryMatched: (count) =>
        `${count} ${count === 1 ? 'track' : 'tracks'} matched`,
      summaryUnmatched: (count) => `${count} unmatched`,
      summaryRead: (count) => `${count} checked`,
      resetReadButton: 'Reset checked',
      resetReadHint: 'Clear all saved checked marks from this browser',
      elapsedMs: (ms) => `${Math.max(1, Math.round(ms))} ms`,
    },
    emptyState: {
      title: 'Paste any messy song recommendation post',
      subtitle:
        'Even 5–6+ tracks mixed with commentary are split instantly in your browser into YouTube Music / Spotify links and album info.',
      steps: [
        'Copy & paste any X post, thread, or song list',
        'Matches titles, aliases, and tie-ups locally in milliseconds',
        'Jump straight to streaming or inspect album info for unreleased gems',
      ],
      multilingualNote:
        'Search accepts Japanese, English, and Romaji titles regardless of the UI language.',
    },
    noMatch: {
      title: "No matching I've Sound / KOTOKO tracks found",
      body: 'Try including a track title, partial title, alias, or anime/game tie-up name.',
    },
    track: {
      matchedListHeading: 'Matched tracks',
      matchedSnippet: (snippet) => `Matched: "${snippet}"`,
      matchReasons: {
        exact: 'Exact',
        alias: 'Alias',
        substring: 'Partial',
        fuzzy: 'Fuzzy',
        tieUp: 'Tie-up',
      },
      versionTypes: {
        original: 'Original',
        remix: 'Remix',
        short: 'Short',
        acoustic: 'Acoustic',
        cover: 'Cover',
      },
      tieUpCategories: {
        anime: 'Anime',
        'pc-game': 'PC Game',
        game: 'Game',
        movie: 'Movie',
        ova: 'OVA',
        other: 'Tie-up',
      },
      r18Badge: 'R-18',
      r18MaskedButton: (category) =>
        category === 'pc-game'
          ? 'R-18 PC Game (Tap to reveal)'
          : 'R-18 Title (Tap to reveal)',
      r18HideButton: 'Hide',
      albumLabel: 'Album',
      unreleasedBadge: 'Not on streaming',
      unreleasedNote:
        'Confirmed unavailable on streaming services. Check the representative CD release or search on YouTube.',
      unverifiedBadge: 'Streaming unverified',
      unverifiedNote:
        'Auto-matching is unconfirmed, so safe search links are provided to avoid linking the wrong song.',
      platformUnreleasedBadge: (platform) => `${platform}: Not on streaming`,
      platformUnverifiedBadge: (platform) => `${platform}: Unverified`,
      openYoutubeMusic: 'YouTube Music',
      openSpotify: 'Spotify',
      searchYoutube: 'Search on YouTube',
      searchYoutubeHint: 'Search regular YouTube (official MVs, live videos, etc.)',
      searchYoutubeAriaContext: 'Regular YouTube',
      searchYoutubeMusic: 'Search YouTube Music',
      searchSpotify: 'Search Spotify',
      alternativesSummary: (count) => `Other candidates / versions (${count})`,
      directLinkTag: 'Direct',
      readBadge: '✓ Checked',
      unreadAction: 'Mark checked',
      markReadHint: 'Click to mark as checked',
      markUnreadHint: 'Click to mark as unread',
    },
    unmatched: {
      heading: 'Unmatched fragments',
      description:
        'These fragments were not found in the catalog. You can search them directly on YouTube, YouTube Music, or Spotify.',
      resolvedArtistBadge: (artist) => `Detected artist: ${artist}`,
      searchYoutube: 'Search YouTube',
      searchYoutubeMusic: 'Search YouTube Music',
      searchSpotify: 'Search Spotify',
    },
    footer: {
      attributionPrefix: 'Track and tie-up metadata compiled in part from ',
      wikipediaCredit: 'Japanese Wikipedia (CC BY-SA 4.0)',
      musicBrainzCredit: 'MusicBrainz',
      vndbCredit: 'VNDB',
      attributionSuffix: '.',
      disclaimer:
        'Unofficial fan link utility. No audio streaming or lyrics are hosted on this site.',
    },
  },
};
