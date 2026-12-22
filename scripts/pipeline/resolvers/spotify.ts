import {
  isValidSpotifyTrackUrl,
  isValidYouTubeMusicUrl,
} from '../../../src/schema/trackSchema';
import { FileCache, RateLimiter, fetchJsonWithCache } from '../cache';
import { findIveVocalistProfile } from '../sources/musicbrainz';
import type {
  FetchLike,
  RawTrackCandidate,
  StreamingCandidate,
  StreamingMatchScore,
  StreamingResolutionResult,
} from '../types';

/** 厳格な自動照合の最低採用スコア（誤リンク防止ゲート） */
export const STRICT_MATCH_THRESHOLD = 0.85;

/** Spotify Web API エンドポイント */
export const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
export const SPOTIFY_SEARCH_URL = 'https://api.spotify.com/v1/search';

/** ストリーミング候補から除外すべき非原曲・非ボーカル表記 */
const EXCLUDED_STREAMING_TITLE_PATTERN =
  /(?:^|[\s([（\-~〜/])(?:instrumental|inst\.?|off[\s-]?vocal|karaoke|vocal[\s-]?less|カラオケ|インスト|オフボーカル|game[\s-]?size|tv[\s-]?size|ゲームサイズ|nightcore|8bit|music[\s-]?box|オルゴール)(?:$|[\s)\]）\-~〜/.])/i;

const STREAMING_LIVE_PATTERN =
  /(?:[\s([（\-~〜/])live(?:\s*(?:ver\.?|version|at|in|from|recording|\d{4})?)?(?:$|[\s)\]）\-~〜/])|(?:ライブ音源|ライヴ音源)/i;

const VARIANT_VERSION_PATTERN =
  /(?:remix|rmx|acoustic|unplugged|cover|redecorate|album\s*mix|eurobeat|trance|club\s*mix|extended|short\s*ver|resolution\s*ver|\d{4}\s*mix|カバー|リミックス|アコースティック|リデコレイト|りでこれいと)/i;

/** 比較用に文字列を正規化する（NFKC・小文字化・記号統一・カナ統一） */
export function normalizeForMatching(input: string): string {
  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[〜～]/g, '~')
    .replace(/[−–—―]/g, '-')
    .replace(/[ァ-ヶ]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0x60),
    )
    .replace(/[「」『』"'"`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 記号と空白を除いたコンパクト比較用文字列を返す */
function compactNormalized(input: string): string {
  return normalizeForMatching(input).replace(/[\s\-~_/.,!?・☆♪()[\]（）]/g, '');
}

/** 2文字列間のレーベンシュタイン編集距離を計算する */
function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);

  for (let j = 0; j <= b.length; j += 1) {
    prev[j] = j;
  }

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    const chA = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j += 1) {
      const cost = chA === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(
        prev[j]! + 1,
        curr[j - 1]! + 1,
        prev[j - 1]! + cost,
      );
    }
    for (let j = 0; j <= b.length; j += 1) {
      prev[j] = curr[j]!;
    }
  }

  return prev[b.length]!;
}

/** 正規化文字列同士の類似度（0.0 〜 1.0）を計算する */
export function computeStringSimilarity(a: string, b: string): number {
  const normA = normalizeForMatching(a);
  const normB = normalizeForMatching(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const compactA = compactNormalized(normA);
  const compactB = compactNormalized(normB);
  if (compactA && compactA === compactB) {
    return 0.98;
  }

  const maxLen = Math.max(compactA.length, compactB.length);
  if (maxLen === 0) return 0;
  const editSim = 1 - levenshteinDistance(compactA, compactB) / maxLen;

  // トークン単位の Jaccard 類似度も加味する
  const tokensA = new Set(normA.split(/[\s\-~_/()[\]]+/).filter(Boolean));
  const tokensB = new Set(normB.split(/[\s\-~_/()[\]]+/).filter(Boolean));
  let intersection = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) {
      intersection += 1;
    }
  }
  const union = tokensA.size + tokensB.size - intersection;
  const tokenSim = union > 0 ? intersection / union : 0;

  return Math.max(0, Math.min(1, editSim * 0.7 + tokenSim * 0.3));
}

/** トラック側のアーティスト名および公式日英エイリアス集合を展開する */
function buildArtistAliasSet(track: RawTrackCandidate): string[] {
  const names = new Set<string>();
  const rawNames = [...track.artists, ...(track.artistRomaji ?? [])];

  for (const rawName of rawNames) {
    const trimmed = rawName.trim();
    if (!trimmed) continue;
    names.add(trimmed);

    const profile = findIveVocalistProfile(trimmed);
    if (profile) {
      names.add(profile.canonical);
      names.add(profile.romaji);
      for (const alias of profile.aliases) {
        names.add(alias);
      }
    }
  }

  return [...names];
}

/** 候補アーティスト側の名前集合を正規化展開する */
function extractCandidateArtists(candidate: StreamingCandidate): string[] {
  const names = new Set<string>();
  for (const artist of candidate.artists) {
    const trimmed = artist.trim();
    if (!trimmed) continue;
    names.add(trimmed);
    const profile = findIveVocalistProfile(trimmed);
    if (profile) {
      names.add(profile.canonical);
      names.add(profile.romaji);
    }

    // コラボ表記（"KOTOKO & 詩月カオリ"、"KOTOKO、詩月カオリ" 等）を個別アーティストへも展開
    const splitParts = trimmed.split(/\s*(?:[・、,&]|(?:\s+(?:to|and|feat\.?|with)\s+))\s*/i);
    if (splitParts.length > 1) {
      for (const part of splitParts) {
        const cleanPart = part.trim();
        if (!cleanPart) continue;
        names.add(cleanPart);
        const subProfile = findIveVocalistProfile(cleanPart);
        if (subProfile) {
          names.add(subProfile.canonical);
          names.add(subProfile.romaji);
        }
      }
    }
  }

  // YouTube Music の Topic チャンネル名（例: "KOTOKO - Topic"）からもアーティスト名を補完
  if (candidate.channelName) {
    const stripped = candidate.channelName
      .replace(/\s*-\s*topic$/i, '')
      .replace(/\s*トピック$/i, '')
      .trim();
    if (stripped && names.size === 0) {
      names.add(stripped);
      const profile = findIveVocalistProfile(stripped);
      if (profile) {
        names.add(profile.canonical);
        names.add(profile.romaji);
      }
    }
  }

  return [...names];
}

/**
 * 厳格なストリーミング照合スコア計算（Anti-Goal / Review Focus #3 準拠）
 * - 曲名とアーティスト名の両方が STRICT_MATCH_THRESHOLD (0.85) 以上でなければ採用しない
 * - インスト／カラオケ／ライブ音源やバージョン不一致は安全のため却下する
 */
export function scoreStreamingCandidate(
  track: RawTrackCandidate,
  candidate: StreamingCandidate,
): StreamingMatchScore {
  // 1. URL 形式チェック
  const validUrl =
    candidate.platform === 'spotify'
      ? isValidSpotifyTrackUrl(candidate.url)
      : isValidYouTubeMusicUrl(candidate.url);
  if (!validUrl) {
    return {
      accepted: false,
      score: 0,
      titleScore: 0,
      artistScore: 0,
      reason: 'invalid_platform_url',
    };
  }

  // 2. インスト・カラオケ・ゲームサイズ・ライブ音源の誤紐づけを防止
  const candidateTitleNorm = candidate.title.normalize('NFKC');
  if (
    EXCLUDED_STREAMING_TITLE_PATTERN.test(candidateTitleNorm) ||
    STREAMING_LIVE_PATTERN.test(candidateTitleNorm)
  ) {
    return {
      accepted: false,
      score: 0,
      titleScore: 0,
      artistScore: 0,
      reason: 'excluded_candidate_variant',
    };
  }

  // 3. 原曲トラックに対してリミックス／アコースティック／カバー候補が誤マッチしないよう防止
  const trackVersion = track.versionType ?? 'original';
  if (
    trackVersion === 'original' &&
    !VARIANT_VERSION_PATTERN.test(track.title.normalize('NFKC')) &&
    VARIANT_VERSION_PATTERN.test(candidateTitleNorm)
  ) {
    return {
      accepted: false,
      score: 0,
      titleScore: 0,
      artistScore: 0,
      reason: 'version_type_mismatch',
    };
  }

  // 4. タイトル類似度（正式曲名・正規化名・ローマ字表記のうち最大スコア）
  const trackTitles = [
    track.title,
    track.titleNorm,
    track.titleRomaji,
  ].filter((t): t is string => Boolean(t && t.trim().length > 0));

  let titleScore = 0;
  for (const targetTitle of trackTitles) {
    const sim = computeStringSimilarity(targetTitle, candidate.title);
    if (sim > titleScore) {
      titleScore = sim;
    }
  }

  // 5. アーティスト類似度（I've ボーカリスト日英表記ゆれを含めて厳密照合）
  const trackArtists = buildArtistAliasSet(track);
  const candidateArtists = extractCandidateArtists(candidate);

  let artistScore = 0;
  for (const ta of trackArtists) {
    for (const ca of candidateArtists) {
      const sim = computeStringSimilarity(ta, ca);
      if (sim > artistScore) {
        artistScore = sim;
      }
    }
  }

  const combinedScore = Number((titleScore * 0.5 + artistScore * 0.5).toFixed(4));

  // 曲名・アーティスト名のどちらも厳格閾値を満たす場合のみ採用
  if (artistScore < STRICT_MATCH_THRESHOLD) {
    return {
      accepted: false,
      score: combinedScore,
      titleScore,
      artistScore,
      reason: 'artist_mismatch',
    };
  }

  if (titleScore < STRICT_MATCH_THRESHOLD) {
    return {
      accepted: false,
      score: combinedScore,
      titleScore,
      artistScore,
      reason: 'title_mismatch',
    };
  }

  const accepted = combinedScore >= STRICT_MATCH_THRESHOLD;
  return {
    accepted,
    score: combinedScore,
    titleScore,
    artistScore,
    reason: accepted ? 'strict_match_accepted' : 'score_below_threshold',
  };
}

/** Spotify 検索コールバック（テスト時のオフライン差し替え用） */
export type SpotifySearchFn = (
  query: string,
  market?: string,
) => Promise<StreamingCandidate[]>;

export interface ResolveSpotifyOptions {
  /** テストやローカルアダプタ用の検索関数差し替え */
  searchFn?: SpotifySearchFn;
  /** Spotify Client ID（省略時は環境変数 SPOTIFY_CLIENT_ID を参照） */
  clientId?: string;
  /** Spotify Client Secret（省略時は環境変数 SPOTIFY_CLIENT_SECRET を参照） */
  clientSecret?: string;
  /** 優先検索マーケット（デフォルト 'JP'） */
  primaryMarket?: string;
  /** JP で見つからない場合にグローバル検索へフォールバックするか（デフォルト true） */
  fallbackGlobal?: boolean;
  /** キャッシュインスタンス */
  cache?: FileCache;
  /** レートリミッタ */
  rateLimiter?: RateLimiter;
  /** テスト用 fetch 差し替え */
  fetchFn?: FetchLike;
}

interface SpotifyTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
}

interface SpotifySearchApiResponse {
  tracks?: {
    items?: Array<{
      id: string;
      name: string;
      duration_ms?: number;
      external_urls?: { spotify?: string };
      album?: { name?: string };
      artists?: Array<{ name: string }>;
    }>;
  };
}

/** 公式 Spotify Web API（Client Credentials）のアクセストークンを取得する */
export async function fetchSpotifyAccessToken(
  clientId: string,
  clientSecret: string,
  fetchFn: FetchLike = fetch,
): Promise<string> {
  const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString(
    'base64',
  );
  const response = await fetchFn(SPOTIFY_TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });

  if (!response.ok) {
    throw new Error(
      `Spotify 認証トークンの取得に失敗しました: HTTP ${response.status}`,
    );
  }

  const data = (await response.json()) as SpotifyTokenResponse;
  return data.access_token;
}

/** 公式 Spotify Web API を利用した検索関数を生成する（ローカルバッチ実行専用） */
export function createSpotifyApiSearchFn(options: {
  clientId: string;
  clientSecret: string;
  cache?: FileCache;
  rateLimiter?: RateLimiter;
  fetchFn?: FetchLike;
}): SpotifySearchFn {
  const cache = options.cache ?? new FileCache();
  const rateLimiter = options.rateLimiter ?? new RateLimiter(350);
  const fetchFn = options.fetchFn ?? fetch;
  let cachedToken: string | null = null;

  return async (query: string, market?: string): Promise<StreamingCandidate[]> => {
    const params = new URLSearchParams({
      q: query,
      type: 'track',
      limit: '10',
    });
    if (market) {
      params.set('market', market);
    }
    const url = `${SPOTIFY_SEARCH_URL}?${params.toString()}`;

    const data = await fetchJsonWithCache<SpotifySearchApiResponse>({
      namespace: 'spotify',
      cacheKey: `search:${market ?? 'GLOBAL'}:${query}`,
      url,
      init: {
        headers: {
          Authorization: `Bearer ${
            cachedToken ??
            (cachedToken = await fetchSpotifyAccessToken(
              options.clientId,
              options.clientSecret,
              fetchFn,
            ))
          }`,
        },
      },
      cache,
      rateLimiter,
      fetchFn,
    });

    return (data.tracks?.items ?? []).map((item) => ({
      platform: 'spotify' as const,
      id: item.id,
      url:
        item.external_urls?.spotify ??
        `https://open.spotify.com/track/${item.id}`,
      title: item.name,
      artists: (item.artists ?? []).map((a) => a.name),
      album: item.album?.name,
      durationMs: item.duration_ms,
    }));
  };
}

/**
 * Spotify の直リンクを厳格照合で解決する
 * - market=JP を優先検索し、未ヒット時はグローバル検索へフォールバックする
 * - 閾値未満・別アーティスト・認証未設定・エラー時は必ず { status: 'unverified', link: undefined } を返す
 */
export async function resolveSpotifyTrack(
  track: RawTrackCandidate,
  options: ResolveSpotifyOptions = {},
): Promise<StreamingResolutionResult> {
  let searchFn = options.searchFn;
  if (!searchFn) {
    const clientId = options.clientId ?? process.env.SPOTIFY_CLIENT_ID;
    const clientSecret =
      options.clientSecret ?? process.env.SPOTIFY_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      return { status: 'unverified', link: undefined };
    }
    searchFn = createSpotifyApiSearchFn({
      clientId,
      clientSecret,
      cache: options.cache,
      rateLimiter: options.rateLimiter,
      fetchFn: options.fetchFn,
    });
  }

  const primaryArtist = track.artists[0] ?? '';
  const query = `track:${track.title} artist:${primaryArtist}`.trim();
  const primaryMarket = options.primaryMarket ?? 'JP';
  const fallbackGlobal = options.fallbackGlobal ?? true;

  const marketsToTry: Array<string | undefined> = fallbackGlobal
    ? [primaryMarket, undefined]
    : [primaryMarket];

  for (const market of marketsToTry) {
    let candidates: StreamingCandidate[] = [];
    try {
      candidates = await searchFn(query, market);
    } catch {
      continue;
    }

    let bestCandidate: StreamingCandidate | undefined;
    let bestScore = -1;

    for (const candidate of candidates) {
      const scored = scoreStreamingCandidate(track, candidate);
      if (scored.accepted && scored.score > bestScore) {
        bestScore = scored.score;
        bestCandidate = candidate;
      }
    }

    if (bestCandidate) {
      const normalizedUrl = `https://open.spotify.com/track/${bestCandidate.id}`;
      return {
        status: 'available',
        link: {
          url: normalizedUrl,
          id: bestCandidate.id,
          verified: true,
        },
        score: bestScore,
        matchedCandidate: bestCandidate,
      };
    }
  }

  // 自動照合で確信度を満たさない場合は決して 'unreleased' にせず 'unverified' に倒す
  return { status: 'unverified', link: undefined };
}
