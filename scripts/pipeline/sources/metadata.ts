import { FileCache, RateLimiter, fetchJsonWithCache } from '../cache';
import type {
  FetchLike,
  MetadataEnrichment,
  RawTrackCandidate,
} from '../types';
import type { TieUpCategory, TieUpInfo } from '../../../src/types/track';

/** VNDB API v2（Kana API）エンドポイント */
export const VNDB_API_BASE = 'https://api.vndb.org/kana';

/** Wikidata Action API エンドポイント */
export const WIKIDATA_API_BASE = 'https://www.wikidata.org/w/api.php';

/** 日本語 Wikipedia Action API エンドポイント（CC-BY-SA 準拠） */
export const JA_WIKIPEDIA_API_BASE = 'https://ja.wikipedia.org/w/api.php';

export interface MetadataFetchOptions {
  /** キャッシュインスタンス */
  cache?: FileCache;
  /** レートリミッタ（省略時は 600ms 間隔） */
  rateLimiter?: RateLimiter;
  /** テスト用 fetch 差し替え */
  fetchFn?: FetchLike;
}

interface VndbVnResult {
  id: string;
  title: string;
  alttitle?: string | null;
  released?: string | null;
  minage?: number | null;
}

interface VndbReleaseResult {
  id: string;
  minage?: number | null;
  released?: string | null;
}

interface VndbResponse<T> {
  results?: T[];
}

/** VNDB 検索結果が問い合わせたゲームタイトルと妥当に一致するか判定する */
function isVndbTitleMatch(query: string, vn: VndbVnResult): boolean {
  const norm = (s: string) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[〜～~ー−–—―\-!?！？・\s　:：.。,、()（）「」『』\[\]]+/g, '');

  const qNorm = norm(query);
  if (!qNorm) return false;
  const qBase = norm(query.replace(/\s*[〜～~\-－–—(（].*$/, ''));

  const candidates = [vn.alttitle, vn.title]
    .filter((t): t is string => Boolean(t))
    .map(norm);

  for (const cNorm of candidates) {
    if (!cNorm) continue;
    if (cNorm === qNorm) return true;
    if (qNorm.length >= 3 && (cNorm.includes(qNorm) || qNorm.includes(cNorm))) {
      return true;
    }
    if (qBase.length >= 3 && (cNorm.includes(qBase) || qBase.includes(cNorm))) {
      return true;
    }
  }
  return false;
}

/**
 * VNDB API v2 から PC ゲーム作品のタイアップ情報と R-18 判定を取得する
 * - いずれかのリリースに minage >= 18 が含まれる場合は安全側に倒して isR18: true とする
 * - タイトルにサブタイトルが付いて未ヒットの場合は主タイトルのみで再検索する
 */
export async function fetchVndbMetadata(
  gameTitle: string,
  options: MetadataFetchOptions = {},
): Promise<MetadataEnrichment | null> {
  const query = gameTitle.trim();
  if (!query) {
    return null;
  }

  const cache = options.cache ?? new FileCache();
  const rateLimiter = options.rateLimiter ?? new RateLimiter(600);

  const searchVndb = async (term: string): Promise<VndbVnResult | undefined> => {
    const vnBody = JSON.stringify({
      filters: ['search', '=', term],
      fields: 'id, title, alttitle, released',
      results: 5,
    });

    const vnRes = await fetchJsonWithCache<VndbResponse<VndbVnResult>>({
      namespace: 'vndb',
      url: `${VNDB_API_BASE}/vn`,
      init: {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: vnBody,
      },
      cache,
      rateLimiter,
      fetchFn: options.fetchFn,
    });

    return (vnRes.results ?? []).find((vn) => isVndbTitleMatch(term, vn));
  };

  let matchedVn = await searchVndb(query);
  if (!matchedVn) {
    const baseQuery = query
      .replace(/\s*[〜～~\-－–—(（].*$/, '')
      .trim();
    if (baseQuery && baseQuery !== query && baseQuery.length >= 3) {
      matchedVn = await searchVndb(baseQuery);
    }
  }

  if (!matchedVn) {
    return null;
  }

  // 該当作品のリリース一覧から年齢制限（minage）を取得して isR18 を判定
  let isR18 = typeof matchedVn.minage === 'number' && matchedVn.minage >= 18;
  try {
    const releaseBody = JSON.stringify({
      filters: ['vn', '=', ['id', '=', matchedVn.id]],
      fields: 'id, minage, released',
      results: 25,
    });
    const relRes = await fetchJsonWithCache<VndbResponse<VndbReleaseResult>>({
      namespace: 'vndb',
      url: `${VNDB_API_BASE}/release`,
      init: {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: releaseBody,
      },
      cache,
      rateLimiter,
      fetchFn: options.fetchFn,
    });

    if (
      (relRes.results ?? []).some(
        (rel) => typeof rel.minage === 'number' && rel.minage >= 18,
      )
    ) {
      isR18 = true;
    }
  } catch {
    // リリース情報取得に失敗しても作品タイトル自体は返却する
  }

  const canonicalTitle = (matchedVn.alttitle || matchedVn.title).trim();
  const aliases: string[] = [];
  if (matchedVn.title && matchedVn.title.trim() !== canonicalTitle) {
    aliases.push(matchedVn.title.trim());
  }

  return {
    tieUp: {
      title: canonicalTitle,
      category: 'pc-game',
      isR18,
    },
    aliases,
    sourceIds: {
      vndb: matchedVn.id,
    },
  };
}

/**
 * カタログ内の全 PC ゲームタイアップ作品を一意に集約して VNDB API v2 でバッチ照合し、
 * 各楽曲の isR18 判定と別名エイリアスを安全に補完する
 */
export async function enrichCatalogWithVndb(
  tracks: RawTrackCandidate[],
  options: MetadataFetchOptions = {},
): Promise<{
  tracks: RawTrackCandidate[];
  queriedGames: number;
  r18GamesDetected: number;
}> {
  const cache = options.cache ?? new FileCache();
  const rateLimiter = options.rateLimiter ?? new RateLimiter(450);

  // 一意な PC ゲーム作品名を抽出（すでに isR18 確定でも VNDB ID・英語別名補完のため照合）
  const uniqueGameTitles = new Map<string, string>();
  for (const track of tracks) {
    if (track.tieUp?.category === 'pc-game' && track.tieUp.title.trim()) {
      const key = track.tieUp.title.normalize('NFKC').trim().toLowerCase();
      if (!uniqueGameTitles.has(key)) {
        uniqueGameTitles.set(key, track.tieUp.title.trim());
      }
    }
  }

  const vndbByGameKey = new Map<string, MetadataEnrichment | null>();
  let r18GamesDetected = 0;

  for (const [key, gameTitle] of uniqueGameTitles.entries()) {
    try {
      const meta = await fetchVndbMetadata(gameTitle, {
        cache,
        rateLimiter,
        fetchFn: options.fetchFn,
      });
      vndbByGameKey.set(key, meta);
      if (meta?.tieUp?.isR18) {
        r18GamesDetected += 1;
      }
    } catch {
      vndbByGameKey.set(key, null);
    }
  }

  const updated = tracks.map((track) => {
    if (track.tieUp?.category !== 'pc-game' || !track.tieUp.title.trim()) {
      return track;
    }
    const key = track.tieUp.title.normalize('NFKC').trim().toLowerCase();
    const meta = vndbByGameKey.get(key);
    if (!meta) {
      return track;
    }
    return applyMetadataEnrichment(track, meta);
  });

  return {
    tracks: updated,
    queriedGames: uniqueGameTitles.size,
    r18GamesDetected,
  };
}

interface WikidataSearchResponse {
  search?: Array<{
    id: string;
    label?: string;
    description?: string;
    aliases?: string[];
  }>;
}

interface WikidataEntitiesResponse {
  entities?: Record<
    string,
    {
      id: string;
      labels?: Record<string, { value: string }>;
      aliases?: Record<string, Array<{ value: string }>>;
    }
  >;
}

/** Wikidata API から英語／ローマ字表記や別名エイリアスを補完する */
export async function fetchWikidataMetadata(
  title: string,
  artist: string,
  options: MetadataFetchOptions = {},
): Promise<MetadataEnrichment | null> {
  const query = `${title.trim()} ${artist.trim()}`.trim();
  if (!query) {
    return null;
  }

  const cache = options.cache ?? new FileCache();
  const rateLimiter = options.rateLimiter ?? new RateLimiter(600);

  const searchUrl = `${WIKIDATA_API_BASE}?action=wbsearchentities&format=json&language=ja&uselang=ja&limit=5&search=${encodeURIComponent(query)}`;
  const searchRes = await fetchJsonWithCache<WikidataSearchResponse>({
    namespace: 'wikidata',
    url: searchUrl,
    cache,
    rateLimiter,
    fetchFn: options.fetchFn,
  });

  const best = searchRes.search?.[0];
  if (!best) {
    return null;
  }

  const entityUrl = `${WIKIDATA_API_BASE}?action=wbgetentities&format=json&ids=${encodeURIComponent(best.id)}&props=labels|aliases&languages=ja|en`;
  const entityRes = await fetchJsonWithCache<WikidataEntitiesResponse>({
    namespace: 'wikidata',
    url: entityUrl,
    cache,
    rateLimiter,
    fetchFn: options.fetchFn,
  });

  const entity = entityRes.entities?.[best.id];
  if (!entity) {
    return null;
  }

  const enLabel = entity.labels?.en?.value?.trim();
  const aliasSet = new Set<string>();
  for (const lang of ['ja', 'en']) {
    for (const item of entity.aliases?.[lang] ?? []) {
      const value = item.value.trim();
      if (value && value.toLowerCase() !== title.trim().toLowerCase()) {
        aliasSet.add(value);
      }
    }
  }
  if (enLabel && enLabel.toLowerCase() !== title.trim().toLowerCase()) {
    aliasSet.add(enLabel);
  }

  return {
    titleRomaji: enLabel,
    aliases: [...aliasSet],
    sourceIds: {
      wikidata: best.id,
    },
  };
}

interface WikipediaSearchResponse {
  query?: {
    search?: Array<{
      pageid: number;
      title: string;
    }>;
  };
}

interface WikipediaExtractResponse {
  query?: {
    pages?: Record<
      string,
      {
        pageid?: number;
        title?: string;
        extract?: string;
      }
    >;
  };
}

/**
 * 日本語 Wikipedia の導入文テキストからかな読み・タイアップ情報を抽出する
 * （CC-BY-SA 準拠データとして利用し、UI フッターにクレジットを表示する）
 */
export function parseWikipediaIntroMetadata(
  intro: string,
  trackTitle: string,
): MetadataEnrichment {
  const enrichment: MetadataEnrichment = {};
  const normalizedIntro = intro.normalize('NFKC');

  // 例: 「緋色の空」（ひしょくのそら、...）や「涙の誓い」（なみだのちかい）からかな読みを抽出
  const kanaMatch = normalizedIntro.match(
    /[「『][^」』]+[」』]\s*[（(]([ぁ-んァ-ヶー・\s]+?)(?:[、,）)])/,
  );
  if (kanaMatch?.[1]) {
    const kana = kanaMatch[1]
      .trim()
      .replace(/[ァ-ヶ]/g, (ch) =>
        String.fromCharCode(ch.charCodeAt(0) - 0x60),
      );
    if (kana.length > 0) {
      enrichment.titleKana = kana;
    }
  }

  // タイアップ作品名・カテゴリ・起用区分の簡易抽出
  const tieUpMatch = normalizedIntro.match(
    /(テレビアニメ|アニメ|アダルトゲーム|PCゲーム|パソコンゲーム|美少女ゲーム|OVA|劇場アニメ|ゲーム)[『「]([^』」]+)[』」](?:の)?(オープニングテーマ|エンディングテーマ|挿入歌|主題歌|イメージソング)/,
  );
  if (tieUpMatch) {
    const [, mediaKind, workTitle, roleRaw] = tieUpMatch;
    if (workTitle && workTitle.trim() !== trackTitle.trim()) {
      let category: TieUpCategory = 'other';
      let isR18 = false;
      if (mediaKind === 'テレビアニメ' || mediaKind === 'アニメ') {
        category = 'anime';
      } else if (mediaKind === '劇場アニメ') {
        category = 'movie';
      } else if (mediaKind === 'OVA') {
        category = 'ova';
      } else if (
        mediaKind === 'アダルトゲーム' ||
        mediaKind === '美少女ゲーム'
      ) {
        category = 'pc-game';
        isR18 = true;
      } else if (
        mediaKind === 'PCゲーム' ||
        mediaKind === 'パソコンゲーム'
      ) {
        category = 'pc-game';
      } else if (mediaKind === 'ゲーム') {
        category = 'game';
      }

      const roleMap: Record<string, string> = {
        オープニングテーマ: 'OP',
        エンディングテーマ: 'ED',
        挿入歌: '挿入歌',
        主題歌: '主題歌',
        イメージソング: 'イメージソング',
      };
      const role = roleRaw ? roleMap[roleRaw] ?? roleRaw : undefined;

      const tieUp: TieUpInfo = {
        title: workTitle.trim(),
        category,
        ...(role ? { role } : {}),
        isR18,
      };
      enrichment.tieUp = tieUp;
      if (role) {
        enrichment.aliases = [`${workTitle.trim()} ${role}`];
      }
    }
  }

  return enrichment;
}

/** 日本語 Wikipedia API からかな読み・タイアップ情報を補完する（CC-BY-SA 準拠） */
export async function fetchJaWikipediaMetadata(
  title: string,
  artist: string,
  options: MetadataFetchOptions = {},
): Promise<MetadataEnrichment | null> {
  const query = `${title.trim()} ${artist.trim()}`.trim();
  if (!query) {
    return null;
  }

  const cache = options.cache ?? new FileCache();
  const rateLimiter = options.rateLimiter ?? new RateLimiter(600);

  const searchUrl = `${JA_WIKIPEDIA_API_BASE}?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=3&format=json`;
  const searchRes = await fetchJsonWithCache<WikipediaSearchResponse>({
    namespace: 'ja-wikipedia',
    url: searchUrl,
    cache,
    rateLimiter,
    fetchFn: options.fetchFn,
  });

  const topPage = searchRes.query?.search?.[0];
  if (!topPage) {
    return null;
  }

  const extractUrl = `${JA_WIKIPEDIA_API_BASE}?action=query&prop=extracts&exintro=1&explaintext=1&titles=${encodeURIComponent(topPage.title)}&format=json`;
  const extractRes = await fetchJsonWithCache<WikipediaExtractResponse>({
    namespace: 'ja-wikipedia',
    url: extractUrl,
    cache,
    rateLimiter,
    fetchFn: options.fetchFn,
  });

  const pages = extractRes.query?.pages;
  const page = pages ? Object.values(pages)[0] : undefined;
  if (!page?.extract) {
    return null;
  }

  const parsed = parseWikipediaIntroMetadata(page.extract, title);
  return {
    ...parsed,
    sourceIds: {
      wikipedia: page.title ?? topPage.title,
    },
  };
}

/** 収集済み楽曲候補に対し、Wikidata / 日本語 Wikipedia / VNDB v2 のメタデータを安全にマージ補完する */
export async function enrichTrackMetadata(
  track: RawTrackCandidate,
  options: MetadataFetchOptions = {},
): Promise<RawTrackCandidate> {
  const primaryArtist = track.artists[0] ?? '';
  let enriched: RawTrackCandidate = {
    ...track,
    aliases: [...(track.aliases ?? [])],
    sourceIds: { ...(track.sourceIds ?? {}) },
  };

  // 1. 日本語 Wikipedia からかな読み・タイアップ情報を補完
  if (!enriched.titleKana || !enriched.tieUp) {
    try {
      const wiki = await fetchJaWikipediaMetadata(
        enriched.title,
        primaryArtist,
        options,
      );
      if (wiki) {
        enriched = applyMetadataEnrichment(enriched, wiki);
      }
    } catch {
      // 外部 API エラー時は既存データを保持して継続
    }
  }

  // 2. Wikidata から英語／ローマ字表記や別名を補完
  if (!enriched.titleRomaji) {
    try {
      const wd = await fetchWikidataMetadata(
        enriched.title,
        primaryArtist,
        options,
      );
      if (wd) {
        enriched = applyMetadataEnrichment(enriched, wd);
      }
    } catch {
      // 外部 API エラー時は既存データを保持して継続
    }
  }

  // 3. PC ゲームタイアップがある場合は VNDB API v2 で isR18 判定を補完
  if (enriched.tieUp && enriched.tieUp.category === 'pc-game') {
    try {
      const vndb = await fetchVndbMetadata(enriched.tieUp.title, options);
      if (vndb) {
        enriched = applyMetadataEnrichment(enriched, vndb);
      }
    } catch {
      // 外部 API エラー時は既存データを保持して継続
    }
  }

  return enriched;
}

/** 既存フィールドを壊さずに MetadataEnrichment を RawTrackCandidate へ適用する */
export function applyMetadataEnrichment(
  track: RawTrackCandidate,
  enrichment: MetadataEnrichment,
): RawTrackCandidate {
  const mergedAliases = Array.from(
    new Set([...(track.aliases ?? []), ...(enrichment.aliases ?? [])]),
  );

  let mergedTieUp = track.tieUp ?? null;
  if (!mergedTieUp && enrichment.tieUp) {
    mergedTieUp = enrichment.tieUp;
  } else if (mergedTieUp && enrichment.tieUp) {
    // R-18 フラグは安全側（どちらかが true なら true）を優先する
    mergedTieUp = {
      ...mergedTieUp,
      role: mergedTieUp.role ?? enrichment.tieUp.role,
      isR18: mergedTieUp.isR18 || enrichment.tieUp.isR18,
    };
  }

  return {
    ...track,
    titleKana: track.titleKana || enrichment.titleKana,
    titleRomaji: track.titleRomaji || enrichment.titleRomaji,
    aliases: mergedAliases,
    tieUp: mergedTieUp,
    sourceIds: {
      ...(track.sourceIds ?? {}),
      ...(enrichment.sourceIds ?? {}),
    },
  };
}
