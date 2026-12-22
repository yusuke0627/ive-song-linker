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

/** フォールバック検索リンク生成オプション */
export interface FallbackSearchOptions {
  /** 検索クエリに歌手名を含めるか（既定値: true） */
  includeArtist?: boolean;
}

/**
 * 曲名と任意のアーティスト名から URL エンコード済みのフォールバック検索リンクを生成する。
 * `includeArtist` が既定（true）かつ歌手名があり、曲名に歌手名が含まれていない場合は
 * 「歌手名 + 曲名」の語順でクエリを組み立てる。
 */
export function buildFallbackSearchLinks(
  title: string,
  artist?: string,
  options?: FallbackSearchOptions,
): FallbackSearchLinks {
  const trimmedTitle = title.trim();
  const trimmedArtist = artist?.trim() ?? '';
  const includeArtist = options?.includeArtist !== false;

  const alreadyContainsArtist =
    trimmedArtist.length > 0 &&
    trimmedTitle
      .normalize('NFKC')
      .toLowerCase()
      .includes(trimmedArtist.normalize('NFKC').toLowerCase());

  const query =
    includeArtist && trimmedArtist && !alreadyContainsArtist
      ? trimmedTitle
        ? `${trimmedArtist} ${trimmedTitle}`
        : trimmedArtist
      : trimmedTitle;

  const encoded = encodeURIComponent(query);

  return {
    youtube: `https://www.youtube.com/results?search_query=${encoded}`,
    youtubeMusic: `https://music.youtube.com/search?q=${encoded}`,
    spotify: `https://open.spotify.com/search/${encoded}`,
  };
}
