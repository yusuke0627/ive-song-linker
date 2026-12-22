import { FileCache, RateLimiter } from '../cache';
import type {
  FetchLike,
  RawTrackCandidate,
  StreamingCandidate,
  StreamingResolutionResult,
} from '../types';
import { scoreStreamingCandidate } from './spotify';

/** YouTube Music InnerTube 検索エンドポイント（オフライン・ローカル実行限定） */
export const YTMUSIC_INNERTUBE_SEARCH_URL =
  'https://music.youtube.com/youtubei/v1/search?prettyPrint=false';

/** YouTube Music の公式「曲（Songs）」タブ絞り込みパラメータ */
export const YTMUSIC_SONGS_FILTER_PARAMS = 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D';

/** YouTube Music のチャンネル信頼度分類 */
export type YtMusicChannelTier = 'topic' | 'official' | 'song' | 'untrusted';

/** 非公式ファン転載・MAD・歌詞動画などを弾くパターン */
const UNOFFICIAL_CHANNEL_OR_TITLE_PATTERN =
  /(?:reupload|fan[\s-]?channel|anime[\s-]?fan|amv|mad\b|nightcore|lyrics?\s*video|歌詞動画|弾いてみた|歌ってみた|作業用|高音質|unofficial)/i;

/** Topic チャンネル判定パターン（例: "KOTOKO - Topic", "川田まみ - トピック"） */
const TOPIC_CHANNEL_PATTERN = /(?:\s-\s*topic|\s-\s*トピック|\s+トピック)$/i;

/** 公式レーベル／アーティストチャンネル判定パターン */
const OFFICIAL_LABEL_PATTERN =
  /(?:nbcuniversal|geneon|lantis|warner\s*bros\.?\s*japan|pony\s*canyon|i've\s*sound|ive\s*official|official\s*artist|公式)/i;

/** YouTube Music 候補のチャンネル信頼度を判定する */
export function classifyYtMusicCandidate(
  candidate: StreamingCandidate,
): YtMusicChannelTier {
  const channel = (candidate.channelName ?? '').normalize('NFKC').trim();
  const title = candidate.title.normalize('NFKC').trim();

  // 明らかなファン転載・AMV・歌詞動画・非公式チャンネルは常に untrusted
  if (
    UNOFFICIAL_CHANNEL_OR_TITLE_PATTERN.test(channel) ||
    UNOFFICIAL_CHANNEL_OR_TITLE_PATTERN.test(title)
  ) {
    return 'untrusted';
  }

  if (candidate.isTopicChannel === true || TOPIC_CHANNEL_PATTERN.test(channel)) {
    return 'topic';
  }

  if (
    candidate.isOfficialArtistChannel === true ||
    OFFICIAL_LABEL_PATTERN.test(channel)
  ) {
    return 'official';
  }

  // YouTube Music の公式「曲（song）」エンティティは許容
  if (candidate.resultType === 'song') {
    return 'song';
  }

  // 公式フラグのない通常動画（resultType === 'video' 等）はファン転載リスクがあるため untrusted
  return 'untrusted';
}

/** チャンネル信頼度に応じた優先度ボーナス（Topic > 公式チャンネル > song） */
function channelPriorityWeight(tier: YtMusicChannelTier): number {
  switch (tier) {
    case 'topic':
      return 3;
    case 'official':
      return 2;
    case 'song':
      return 1;
    case 'untrusted':
      return 0;
  }
}

/** YouTube Music 検索ランナー型（テスト時はモックを注入して完全オフライン実行） */
export type YtMusicSearchRunner = (
  query: string,
) => Promise<StreamingCandidate[]>;

export interface ResolveYtMusicOptions {
  /** テストやローカル実検索用の検索ランナー */
  searchRunner?: YtMusicSearchRunner;
  /** キャッシュインスタンス（ローカル実検索時に利用） */
  cache?: FileCache;
  /** レートリミッタ（ローカル実検索時に利用） */
  rateLimiter?: RateLimiter;
}

interface YtMusicRun {
  text?: string;
  navigationEndpoint?: {
    browseEndpoint?: {
      browseEndpointContextSupportedConfigs?: {
        browseEndpointContextMusicConfig?: {
          pageType?: string;
        };
      };
    };
  };
}

interface YtMusicResponsiveListItem {
  playlistItemData?: { videoId?: string };
  overlay?: {
    musicItemThumbnailOverlayRenderer?: {
      content?: {
        musicPlayButtonRenderer?: {
          playNavigationEndpoint?: {
            watchEndpoint?: { videoId?: string };
          };
        };
      };
    };
  };
  flexColumns?: Array<{
    musicResponsiveListItemFlexColumnRenderer?: {
      text?: { runs?: YtMusicRun[] };
    };
  }>;
}

/** MM:SS 形式の再生時間文字列をミリ秒へ変換する */
function parseDurationMs(text: string): number | undefined {
  const m = text.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return undefined;
  return (Number(m[1]) * 60 + Number(m[2])) * 1000;
}

/** YouTube Music InnerTube 検索レスポンスから公式ソング候補一覧を抽出する */
export function parseYtMusicInnerTubeResponse(
  payload: unknown,
): StreamingCandidate[] {
  const items: YtMusicResponsiveListItem[] = [];

  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    const record = node as Record<string, unknown>;
    if (
      record.musicResponsiveListItemRenderer &&
      typeof record.musicResponsiveListItemRenderer === 'object'
    ) {
      items.push(
        record.musicResponsiveListItemRenderer as YtMusicResponsiveListItem,
      );
      return;
    }
    for (const val of Object.values(record)) {
      walk(val);
    }
  };

  walk(payload);

  const candidates: StreamingCandidate[] = [];
  const seenIds = new Set<string>();

  for (const item of items) {
    const videoId =
      item.playlistItemData?.videoId ??
      item.overlay?.musicItemThumbnailOverlayRenderer?.content
        ?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint
        ?.videoId;
    if (!videoId || seenIds.has(videoId)) continue;

    const titleRuns =
      item.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text
        ?.runs ?? [];
    const title = titleRuns
      .map((r) => r.text ?? '')
      .join('')
      .trim();
    if (!title) continue;

    const metaRuns =
      item.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text
        ?.runs ?? [];

    const artists: string[] = [];
    let album: string | undefined;
    let durationMs: number | undefined;

    // 1. pageType が明示されているランからアーティスト・アルバムを抽出
    for (const run of metaRuns) {
      const text = (run.text ?? '').trim();
      if (!text || text === '•' || text === '&' || text === ',' || text === '、') {
        continue;
      }
      const pageType =
        run.navigationEndpoint?.browseEndpoint
          ?.browseEndpointContextSupportedConfigs
          ?.browseEndpointContextMusicConfig?.pageType;

      if (pageType === 'MUSIC_PAGE_TYPE_ARTIST') {
        if (!artists.includes(text)) artists.push(text);
      } else if (pageType === 'MUSIC_PAGE_TYPE_ALBUM' && !album) {
        album = text;
      } else {
        const parsedDur = parseDurationMs(text);
        if (parsedDur !== undefined) {
          durationMs = parsedDur;
        }
      }
    }

    // 2. pageType が省略されている場合は ' • ' 区切りの先頭セグメントからアーティスト名を補完
    if (artists.length === 0 && metaRuns.length > 0) {
      const joined = metaRuns.map((r) => r.text ?? '').join('');
      const segments = joined
        .split('•')
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && !/^(?:曲|song|video|動画)$/i.test(s));
      if (segments[0] && parseDurationMs(segments[0]) === undefined) {
        artists.push(segments[0]);
      }
      if (!album && segments[1] && parseDurationMs(segments[1]) === undefined) {
        album = segments[1];
      }
    }

    if (artists.length === 0) continue;

    seenIds.add(videoId);
    candidates.push({
      platform: 'youtubeMusic',
      id: videoId,
      url: `https://music.youtube.com/watch?v=${videoId}`,
      title,
      artists,
      ...(album ? { album } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      resultType: 'song',
    });
  }

  return candidates;
}

/**
 * ローカルバッチ専用の YouTube Music 検索ランナーを生成する
 * - CI 環境や本番アプリでは絶対に実行しない
 * - API キー不要の YouTube Music InnerTube（Songs 絞り込み）をキャッシュ＆レート制限付きで呼び出す
 */
export function createLocalYtMusicSearchRunner(options: {
  cache?: FileCache;
  rateLimiter?: RateLimiter;
  fetchFn?: FetchLike;
} = {}): YtMusicSearchRunner {
  const cache = options.cache ?? new FileCache();
  const rateLimiter = options.rateLimiter ?? new RateLimiter(350);
  const fetchFn: FetchLike = options.fetchFn ?? fetch;

  return async (query: string): Promise<StreamingCandidate[]> => {
    // CI 環境では非公式 YouTube Music クライアントを実行しない
    if (process.env.CI === 'true') {
      return [];
    }

    return cache.getOrFetch('ytmusic', `innertube-songs:${query}`, async () => {
      await rateLimiter.wait();
      try {
        const signal =
          typeof AbortSignal !== 'undefined' &&
          typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(15_000)
            : undefined;

        const response = await fetchFn(YTMUSIC_INNERTUBE_SEARCH_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent':
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            Origin: 'https://music.youtube.com',
            Referer: 'https://music.youtube.com/',
            'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8',
          },
          body: JSON.stringify({
            context: {
              client: {
                clientName: 'WEB_REMIX',
                clientVersion: '1.20240501.01.00',
                hl: 'ja',
                gl: 'JP',
              },
            },
            query,
            params: YTMUSIC_SONGS_FILTER_PARAMS,
          }),
          ...(signal ? { signal } : {}),
        });

        if (!response.ok) {
          return [];
        }

        const payload = await response.json();
        return parseYtMusicInnerTubeResponse(payload);
      } catch {
        // ネットワーク一時失敗時は安全に空配列を返し、誤リンクを出さない
        return [];
      }
    });
  };
}

/**
 * YouTube Music の直リンクを厳格照合で解決する（オフライン・ローカル実行限定）
 * - Topic チャンネルおよび公式アーティストチャンネルを最優先し、ファン転載動画は除外する
 * - 確信度不足・別アーティスト・未ヒット時は必ず { status: 'unverified', link: undefined } を返す
 */
export async function resolveYtMusicTrack(
  track: RawTrackCandidate,
  options: ResolveYtMusicOptions = {},
): Promise<StreamingResolutionResult> {
  const searchRunner = options.searchRunner;
  if (!searchRunner) {
    return { status: 'unverified', link: undefined };
  }

  const primaryArtist = track.artists[0] ?? '';
  const query = `${track.title} ${primaryArtist}`.trim();

  let candidates: StreamingCandidate[] = [];
  try {
    candidates = await searchRunner(query);
  } catch {
    return { status: 'unverified', link: undefined };
  }

  interface RankedCandidate {
    candidate: StreamingCandidate;
    score: number;
    priority: number;
  }

  const accepted: RankedCandidate[] = [];

  for (const candidate of candidates) {
    const tier = classifyYtMusicCandidate(candidate);
    if (tier === 'untrusted') {
      continue;
    }

    const scored = scoreStreamingCandidate(track, candidate);
    if (!scored.accepted) {
      continue;
    }

    accepted.push({
      candidate,
      score: scored.score,
      priority: channelPriorityWeight(tier),
    });
  }

  if (accepted.length === 0) {
    return { status: 'unverified', link: undefined };
  }

  // Topic チャンネル／公式チャンネルを最優先し、同順位ならスコアが高い候補を採用
  accepted.sort((a, b) => {
    if (b.priority !== a.priority) {
      return b.priority - a.priority;
    }
    return b.score - a.score;
  });

  const best = accepted[0]!;
  const normalizedUrl = `https://music.youtube.com/watch?v=${best.candidate.id}`;

  return {
    status: 'available',
    link: {
      url: normalizedUrl,
      id: best.candidate.id,
      verified: true,
    },
    score: best.score,
    matchedCandidate: best.candidate,
  };
}
