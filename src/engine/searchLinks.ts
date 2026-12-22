/**
 * 未配信・未確認・未特定楽曲向けの安全なフォールバック検索 URL ビルダー
 */

/** 各プラットフォームのフォールバック検索 URL 群 */
export interface FallbackSearchLinks {
  /** YouTube 検索結果 URL */
  youtube: string;
  /** YouTube Music 検索結果 URL */
  youtubeMusic: string;
  /** Spotify 検索結果 URL */
  spotify: string;
}

/**
 * 曲名と任意のアーティスト名から URL エンコード済みのフォールバック検索リンクを生成する。
 */
export function buildFallbackSearchLinks(
  title: string,
  artist?: string,
): FallbackSearchLinks {
  const trimmedTitle = title.trim();
  const trimmedArtist = artist?.trim() ?? '';

  const query =
    trimmedArtist &&
    !trimmedTitle.toLowerCase().includes(trimmedArtist.toLowerCase())
      ? `${trimmedTitle} ${trimmedArtist}`
      : trimmedTitle;

  const encoded = encodeURIComponent(query);

  return {
    youtube: `https://www.youtube.com/results?search_query=${encoded}`,
    youtubeMusic: `https://music.youtube.com/search?q=${encoded}`,
    spotify: `https://open.spotify.com/search/${encoded}`,
  };
}
