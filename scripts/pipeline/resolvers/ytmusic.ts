import { FileCache, RateLimiter } from '../cache';
import type {
  RawTrackCandidate,
  StreamingCandidate,
  StreamingResolutionResult,
} from '../types';
import { scoreStreamingCandidate } from './spotify';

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

/**
 * ローカルバッチ専用の YouTube Music 検索ランナーを生成する
 * - CI 環境や本番アプリでは絶対に実行しない
 * - ローカル環境に optional な `ytmusic-api` が導入されている場合のみ動的に利用する
 */
export function createLocalYtMusicSearchRunner(options: {
  cache?: FileCache;
  rateLimiter?: RateLimiter;
} = {}): YtMusicSearchRunner {
  const cache = options.cache ?? new FileCache();
  const rateLimiter = options.rateLimiter ?? new RateLimiter(1200);

  return async (query: string): Promise<StreamingCandidate[]> => {
    // CI 環境では非公式 YouTube Music クライアントを実行しない
    if (process.env.CI === 'true') {
      return [];
    }

    return cache.getOrFetch('ytmusic', `search:${query}`, async () => {
      await rateLimiter.wait();
      try {
        // optional 依存としてローカルに導入されている場合のみ動的ロード
        const moduleName = 'ytmusic-api';
        const mod = (await import(/* @vite-ignore */ moduleName)) as {
          default?: new () => {
            initialize: () => Promise<unknown>;
            searchSongs: (q: string) => Promise<
              Array<{
                videoId?: string;
                name?: string;
                artist?: { name?: string };
                artists?: Array<{ name?: string }>;
                album?: { name?: string };
                duration?: number;
              }>
            >;
          };
        };
        if (!mod.default) {
          return [];
        }

        const client = new mod.default();
        await client.initialize();
        const songs = await client.searchSongs(query);

        return songs
          .filter((song): song is typeof song & { videoId: string; name: string } =>
            Boolean(song.videoId && song.name),
          )
          .map((song) => {
            const artistNames = [
              ...(song.artists?.map((a) => a.name).filter((n): n is string => Boolean(n)) ?? []),
              ...(song.artist?.name ? [song.artist.name] : []),
            ];
            return {
              platform: 'youtubeMusic' as const,
              id: song.videoId,
              url: `https://music.youtube.com/watch?v=${song.videoId}`,
              title: song.name,
              artists: Array.from(new Set(artistNames)),
              album: song.album?.name,
              durationMs:
                typeof song.duration === 'number'
                  ? song.duration * 1000
                  : undefined,
              resultType: 'song' as const,
            };
          });
      } catch {
        // ytmusic-api 未インストールまたは一時失敗時は安全に空配列を返す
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
