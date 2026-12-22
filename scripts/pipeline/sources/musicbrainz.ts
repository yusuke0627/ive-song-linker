import {
  FileCache,
  PIPELINE_USER_AGENT,
  RateLimiter,
  fetchJsonWithCache,
} from '../cache';
import type { FetchLike, RawTrackCandidate } from '../types';
import type { AlbumInfo } from '../../../src/types/track';

/** MusicBrainz Web Service v2 のベース URL */
export const MUSICBRAINZ_API_BASE = 'https://musicbrainz.org/ws/2';

/** MusicBrainz の利用ポリシー（1 req/sec 未満）に準拠した最小リクエスト間隔 */
export const MUSICBRAINZ_MIN_INTERVAL_MS = 1100;

/** 収録対象 I've Sound ボーカリスト定義 */
export interface IveVocalistProfile {
  /** 正規の日本語（または主要）表記 */
  canonical: string;
  /** ローマ字／英語表記 */
  romaji: string;
  /** 表記ゆれ・別名義一覧 */
  aliases: string[];
  /** KOTOKO のように I've 卒業後／非 I've 制作曲も含めるか */
  includeNonIveEra: boolean;
}

/** I've Sound 関連ボーカリスト・ユニット一覧 */
export const IVE_VOCALIST_REGISTRY: readonly IveVocalistProfile[] = [
  {
    canonical: 'KOTOKO',
    romaji: 'KOTOKO',
    aliases: ['kotoko', 'コトコ', 'outer', 'kotoko to 詩月カオリ', 'kotoko & 佐藤裕美'],
    includeNonIveEra: true,
  },
  {
    canonical: '川田まみ',
    romaji: 'Mami Kawada',
    aliases: ['川田まみ', 'mami kawada', 'kawada mami'],
    includeNonIveEra: false,
  },
  {
    canonical: 'MELL',
    romaji: 'MELL',
    aliases: ['mell', 'メル'],
    includeNonIveEra: false,
  },
  {
    canonical: '島みやえい子',
    romaji: 'Eiko Shimamiya',
    aliases: [
      '島みやえい子',
      '島宮栄子',
      'eiko shimamiya',
      'shimamiya eiko',
      'peko',
    ],
    includeNonIveEra: false,
  },
  {
    canonical: '詩月カオリ',
    romaji: 'Kaori Utatsuki',
    aliases: ['詩月カオリ', 'kaori utatsuki', 'utatsuki kaori'],
    includeNonIveEra: false,
  },
  {
    canonical: 'MOMO',
    romaji: 'MOMO',
    aliases: ['momo'],
    includeNonIveEra: false,
  },
  {
    canonical: 'Lia',
    romaji: 'Lia',
    aliases: ['lia'],
    includeNonIveEra: false,
  },
  {
    canonical: '彩菜',
    romaji: 'Ayana',
    aliases: ['彩菜', 'ayana'],
    includeNonIveEra: false,
  },
  {
    canonical: 'SHIHO',
    romaji: 'SHIHO',
    aliases: ['shiho'],
    includeNonIveEra: false,
  },
  {
    canonical: '外山麻衣',
    romaji: 'Mai Toyama',
    aliases: ['外山麻衣', 'mai toyama', 'toyama mai'],
    includeNonIveEra: false,
  },
  {
    canonical: '怜奈',
    romaji: 'Rena',
    aliases: ['怜奈', 'rena'],
    includeNonIveEra: false,
  },
  {
    canonical: 'Larval Stage Planning',
    romaji: 'Larval Stage Planning',
    aliases: [
      'larval stage planning',
      '桐島愛里',
      'airi kirishima',
      '朝見凛',
      'rin asami',
      '舞崎なみ',
      'nami maisaki',
    ],
    includeNonIveEra: false,
  },
  {
    canonical: 'RINA',
    romaji: 'RINA',
    aliases: ['rina'],
    includeNonIveEra: false,
  },
  {
    canonical: 'IKU',
    romaji: 'IKU',
    aliases: ['iku'],
    includeNonIveEra: false,
  },
  {
    canonical: '柚子乃',
    romaji: 'YUZUNO',
    aliases: ['柚子乃', 'yuzuno'],
    includeNonIveEra: false,
  },
  {
    canonical: 'C.G mix',
    romaji: 'C.G mix',
    aliases: ['c.g mix', 'cg mix', 'c.g. mix'],
    includeNonIveEra: false,
  },
  {
    canonical: 'Healing Leaf',
    romaji: 'Healing Leaf',
    aliases: ['healing leaf'],
    includeNonIveEra: false,
  },
  {
    canonical: 'Love Planet Five',
    romaji: 'Love Planet Five',
    aliases: ['love planet five', "i've special unit", "i've", "i've sound"],
    includeNonIveEra: false,
  },
];

/** I've クリエイターによる提供曲が多いが収録対象外とする外部歌手一覧 */
export const KNOWN_EXTERNAL_VOCALISTS: readonly string[] = [
  '黒崎真音',
  'maon kurosaki',
  'kurosaki maon',
  'ray',
  '南條愛乃',
  'yoshino nanjo',
  'nanjo yoshino',
  'fripside',
  '井口裕香',
  'yuka iguchi',
  '三澤紗千香',
  'sachika misawa',
  'altima',
  '春奈るな',
  'luna haruna',
  '鈴木このみ',
  'konomi suzuki',
  '佐咲紗花',
  'sayaka sasaki',
];

/** アーティスト名の比較用正規化 */
function normalizeArtistKey(name: string): string {
  return name
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

const EXTERNAL_VOCALIST_SET = new Set(
  KNOWN_EXTERNAL_VOCALISTS.map(normalizeArtistKey),
);

/** インストゥルメンタル／カラオケ／BGM 除外パターン */
const INSTRUMENTAL_PATTERNS: readonly RegExp[] = [
  /(?:^|[\s([（\-~〜/])(?:instrumental|inst\.?|off[\s-]?vocal|karaoke|vocal[\s-]?less|vocalless|less[\s-]?vocal|without[\s-]?vocal|minus[\s-]?one|backing[\s-]?track)(?:$|[\s)\]）\-~〜/.])/i,
  /(?:インストゥルメンタル|インスト|オフボーカル|オリジナル[・\s]?カラオケ|カラオケ|ボーカルレス|ボーカルなし)/i,
  /(?:^|[\s([（\-~〜])bgm(?:$|[\s)\]）\-~〜\d])/i,
  /(?:^|[\s([（\-~〜])(?:music[\s-]?box|オルゴール|8bit|chiptune)(?:$|[\s)\]）\-~〜])/i,
];

/** ライブ音源除外パターン（曲名途中の "ALIVE" 等は誤除外しないよう境界を厳密化） */
const LIVE_PATTERNS: readonly RegExp[] = [
  /(?:[\s([（\-~〜/])live(?:\s*(?:ver\.?|version|at|in|from|recording|edition|\d{4})?)?(?:$|[\s)\]）\-~〜/])/i,
  /^\s*live\s+(?:at|in|from)\b/i,
  /(?:ライブ音源|ライヴ音源|ライブ\s*ver|ライヴ\s*ver|at\s*武道館|武道館ライブ)/i,
];

/** ゲームサイズ・TVサイズ単体除外パターン */
const GAME_SIZE_PATTERNS: readonly RegExp[] = [
  /(?:game[\s-]?size|gamesize|game[\s-]?ver\.?|game[\s-]?version|game[\s-]?edit)/i,
  /(?:tv[\s-]?size|tvsize|tv[\s-]?ver\.?|tv[\s-]?edit|anime[\s-]?size)/i,
  /(?:ゲームサイズ|ゲーム\s*ver|tvサイズ|テレビサイズ|short[\s-]?size)/i,
];

/** 非 I've カバー除外パターン */
const NON_IVE_COVER_PATTERNS: readonly RegExp[] = [
  /(?:^|[\s([（\-~〜/])(?:cover|tribute|歌ってみた|カバー|弾いてみた)(?:$|[\s)\]）\-~〜/])/i,
];

/** アーティスト名が KOTOKO（または KOTOKO 参加名義）に該当するかを判定する */
export function isKotokoArtist(artist: string): boolean {
  const norm = normalizeArtistKey(artist);
  if (norm === 'kotoko' || norm === 'コトコ' || norm === 'outer') {
    return true;
  }
  // コラボ名義（例: "KOTOKO to 詩月カオリ", "KOTOKO & ..."）も KOTOKO 歌唱曲として含める
  return /\bkotoko\b/.test(norm);
}

/** アーティスト名が登録済み I've ボーカリストに該当するか検索する */
export function findIveVocalistProfile(
  artist: string,
): IveVocalistProfile | undefined {
  const norm = normalizeArtistKey(artist);
  if (isKotokoArtist(artist)) {
    return IVE_VOCALIST_REGISTRY[0];
  }

  for (const profile of IVE_VOCALIST_REGISTRY) {
    if (
      normalizeArtistKey(profile.canonical) === norm ||
      normalizeArtistKey(profile.romaji) === norm ||
      profile.aliases.some((alias) => normalizeArtistKey(alias) === norm)
    ) {
      return profile;
    }
  }
  return undefined;
}

/** アーティスト名が明示的な外部歌手（提供曲除外対象）かを判定する */
export function isExternalVocalist(artist: string): boolean {
  return EXTERNAL_VOCALIST_SET.has(normalizeArtistKey(artist));
}

/** タイトル・補足情報・タグが正規表現群のいずれかに一致するか判定する */
function matchesAnyPattern(
  texts: Array<string | undefined>,
  patterns: readonly RegExp[],
): boolean {
  for (const text of texts) {
    if (!text) continue;
    const normalized = text.normalize('NFKC');
    if (patterns.some((pattern) => pattern.test(normalized))) {
      return true;
    }
  }
  return false;
}

/**
 * 収録境界フィルタ（設計書 Section 2 準拠）
 * - 収録対象: I've 制作ボーカル曲すべて + KOTOKO 全曲（I've 卒業後含む）
 * - 除外対象: インストゥルメンタル／BGM、ゲームサイズ／TVサイズ単体、ライブ音源、非 I've カバー、外部歌手への提供曲
 */
export function shouldIncludeRawTrack(raw: RawTrackCandidate): boolean {
  const title = raw.title?.trim();
  if (!title || !raw.artists || raw.artists.length === 0) {
    return false;
  }

  const tags = (raw.tags ?? []).map((tag) => tag.normalize('NFKC').toLowerCase());
  const inspectTexts = [raw.title, raw.disambiguation];

  // 1. インストゥルメンタル／BGM／カラオケを除外
  if (
    raw.isInstrumental === true ||
    tags.includes('instrumental') ||
    tags.includes('bgm') ||
    tags.includes('karaoke') ||
    matchesAnyPattern(inspectTexts, INSTRUMENTAL_PATTERNS)
  ) {
    return false;
  }

  // 2. ライブ音源を除外
  if (
    raw.isLive === true ||
    tags.includes('live') ||
    matchesAnyPattern(inspectTexts, LIVE_PATTERNS)
  ) {
    return false;
  }

  // 3. ゲームサイズ／TVサイズ単体を除外
  if (
    raw.isGameSize === true ||
    tags.includes('game size') ||
    tags.includes('tv size') ||
    matchesAnyPattern(inspectTexts, GAME_SIZE_PATTERNS)
  ) {
    return false;
  }

  // 4. 非 I've カバー音源を除外
  const looksLikeCover =
    raw.versionType === 'cover' ||
    tags.includes('cover') ||
    matchesAnyPattern(inspectTexts, NON_IVE_COVER_PATTERNS);
  if (looksLikeCover && raw.isIveProduced !== true) {
    return false;
  }

  // アーティスト配列とローマ字配列を統合してボーカリスト判定
  const allArtistNames = [...raw.artists, ...(raw.artistRomaji ?? [])].filter(
    (name) => name.trim().length > 0,
  );

  // 5. KOTOKO 歌唱曲は I've 卒業後（isIveProduced === false）も含めすべて収録対象
  if (allArtistNames.some(isKotokoArtist)) {
    return true;
  }

  // 6. 明示的な外部歌手（黒崎真音・Ray・南條愛乃 等）は I've クリエイター提供曲でも除外
  if (allArtistNames.some(isExternalVocalist)) {
    return false;
  }

  // 7. I've Sound 所属・関連ボーカリストの判定
  const matchedProfiles = allArtistNames
    .map(findIveVocalistProfile)
    .filter((p): p is IveVocalistProfile => p !== undefined);

  if (matchedProfiles.length > 0) {
    // KOTOKO 以外は明示的に非 I've 制作（isIveProduced === false）と判明している曲を除外
    if (raw.isIveProduced === false) {
      return false;
    }
    return true;
  }

  // 8. レジストリ外のスポット参加ボーカリストは I've 制作が明示確認された曲のみ収録
  return raw.isIveProduced === true;
}

/** MusicBrainz API レスポンス型（必要最小限のフィールド） */
export interface MusicBrainzRecording {
  id: string;
  title: string;
  disambiguation?: string;
  length?: number | null;
  'artist-credit'?: Array<{
    name?: string;
    artist?: {
      id?: string;
      name?: string;
      'sort-name'?: string;
    };
  }>;
  releases?: Array<{
    title?: string;
    date?: string;
  }>;
  tags?: Array<{
    name?: string;
    count?: number;
  }>;
}

interface MusicBrainzRecordingSearchResponse {
  count?: number;
  offset?: number;
  recordings?: MusicBrainzRecording[];
}

/** MusicBrainz のレコーディング 1 件を RawTrackCandidate へ変換する */
export function mapMusicBrainzRecording(
  recording: MusicBrainzRecording,
  fallbackArtist?: string,
): RawTrackCandidate {
  const artists: string[] = [];
  const artistRomaji: string[] = [];

  for (const credit of recording['artist-credit'] ?? []) {
    const rawName = (credit.name ?? credit.artist?.name ?? '').trim();
    if (!rawName) continue;
    const profile = findIveVocalistProfile(rawName);
    const canonical = profile ? profile.canonical : rawName;
    if (!artists.includes(canonical)) {
      artists.push(canonical);
    }
    const romaji = profile ? profile.romaji : rawName;
    if (!artistRomaji.includes(romaji)) {
      artistRomaji.push(romaji);
    }
  }

  if (artists.length === 0 && fallbackArtist) {
    const profile = findIveVocalistProfile(fallbackArtist);
    artists.push(profile ? profile.canonical : fallbackArtist);
    artistRomaji.push(profile ? profile.romaji : fallbackArtist);
  }

  const albums: AlbumInfo[] = [];
  const seenAlbums = new Set<string>();
  for (const release of recording.releases ?? []) {
    const albumTitle = release.title?.trim();
    if (!albumTitle) continue;
    const key = albumTitle.toLowerCase();
    if (seenAlbums.has(key)) continue;
    seenAlbums.add(key);

    const yearMatch = release.date?.match(/^(\d{4})/);
    const year = yearMatch ? Number(yearMatch[1]) : undefined;
    albums.push(
      year && year >= 1990 && year <= 2100
        ? { title: albumTitle, year }
        : { title: albumTitle },
    );
  }

  const tags = (recording.tags ?? [])
    .map((t) => t.name?.trim())
    .filter((name): name is string => Boolean(name));

  return {
    title: recording.title.trim(),
    artists,
    artistRomaji,
    albums,
    disambiguation: recording.disambiguation?.trim() || undefined,
    tags,
    durationMs:
      typeof recording.length === 'number' && recording.length > 0
        ? recording.length
        : undefined,
    source: 'musicbrainz',
    sourceIds: {
      musicbrainz: recording.id,
    },
  };
}

export interface MusicBrainzCollectOptions {
  /** キャッシュインスタンス（省略時は data/.cache を使用） */
  cache?: FileCache;
  /** レートリミッタ（省略時は 1100ms 間隔） */
  rateLimiter?: RateLimiter;
  /** テスト用 fetch 差し替え */
  fetchFn?: FetchLike;
  /** 収集対象ボーカリストの絞り込み（省略時は全レジストリ） */
  vocalists?: readonly IveVocalistProfile[];
  /** 1アーティストあたりの最大取得件数（デフォルト 100） */
  maxPerArtist?: number;
}

/** MusicBrainz API から I've ボーカリスト＋KOTOKO のボーカル曲を収集する */
export async function collectMusicBrainzTracks(
  options: MusicBrainzCollectOptions = {},
): Promise<RawTrackCandidate[]> {
  const cache = options.cache ?? new FileCache();
  const rateLimiter =
    options.rateLimiter ?? new RateLimiter(MUSICBRAINZ_MIN_INTERVAL_MS);
  const vocalists = options.vocalists ?? IVE_VOCALIST_REGISTRY;
  const maxPerArtist = options.maxPerArtist ?? 100;
  const pageSize = Math.min(100, maxPerArtist);

  const collected: RawTrackCandidate[] = [];

  for (const vocalist of vocalists) {
    let offset = 0;
    while (offset < maxPerArtist) {
      const query = encodeURIComponent(`artist:"${vocalist.canonical}"`);
      const url = `${MUSICBRAINZ_API_BASE}/recording?query=${query}&fmt=json&limit=${pageSize}&offset=${offset}`;

      const payload = await fetchJsonWithCache<MusicBrainzRecordingSearchResponse>({
        namespace: 'musicbrainz',
        url,
        init: {
          headers: {
            'User-Agent': PIPELINE_USER_AGENT,
          },
        },
        cache,
        rateLimiter,
        fetchFn: options.fetchFn,
      });

      const recordings = payload.recordings ?? [];
      if (recordings.length === 0) {
        break;
      }

      for (const recording of recordings) {
        const candidate = mapMusicBrainzRecording(recording, vocalist.canonical);
        if (shouldIncludeRawTrack(candidate)) {
          collected.push(candidate);
        }
      }

      offset += recordings.length;
      if (
        recordings.length < pageSize ||
        (typeof payload.count === 'number' && offset >= payload.count)
      ) {
        break;
      }
    }
  }

  return collected;
}
