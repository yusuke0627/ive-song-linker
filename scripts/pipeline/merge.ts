import { createHash } from 'node:crypto';
import {
  isValidSpotifyTrackUrl,
  isValidYouTubeMusicUrl,
  validateTrackDatabase,
} from '../../src/schema/trackSchema';
import type {
  AlbumInfo,
  AvailabilityState,
  PlatformLink,
  TieUpInfo,
  TrackDatabase,
  TrackOverridePatch,
  TrackOverridesFile,
  TrackRecord,
  TrackVersionType,
} from '../../src/types/track';
import { findIveVocalistProfile } from './sources/musicbrainz';
import type { RawTrackCandidate, StreamingPlatform } from './types';

/** 検索・重複判定用の曲名正規化（NFKC・小文字化・波ダッシュ／ハイフン／アポストロフィ統一） */
export function normalizeTrackTitle(title: string): string {
  return title
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[〜～]/g, '~')
    .replace(/[−–—―]/g, '-')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ');
}

/** タイトル文字列からバージョン種別を推定する */
export function detectVersionType(
  title: string,
  explicit?: TrackVersionType,
): TrackVersionType {
  if (explicit) {
    return explicit;
  }

  const normalized = title.normalize('NFKC');
  if (
    /(?:^|[\s([（\-~〜/])(?:cover|covers|カバー|front\s*line\s*covers)(?:$|[\s)\]）\-~〜/])/i.test(
      normalized,
    )
  ) {
    return 'cover';
  }
  if (
    /(?:^|[\s([（\-~〜/])(?:acoustic|unplugged|アコースティック)(?:$|[\s)\]）\-~〜/.])/i.test(
      normalized,
    )
  ) {
    return 'acoustic';
  }
  // "Short Circuit" 等の通常曲名を誤判定しないよう、括弧／ハイフン囲いまたは short ver 形式に限定する
  if (
    /(?:short\s*(?:ver\.?|version|edit|mix|cut)|[([（\-~〜]\s*short\s*[)\]）\-~〜]|ショート\s*(?:ver\.?|バージョン))/i.test(
      normalized,
    )
  ) {
    return 'short';
  }
  if (
    /(?:^|[\s([（\-~〜/])(?:remix|re-mix|rmx|eurobeat|trance|club[\s-]?mix|album[\s-]?mix|extended|redecorate|mixed[\s-]?up|arrange|\d{4}\s*mix|リミックス|りでこれいと|リデコレイト)(?:$|[\s)\]）\-~〜/])/i.test(
      normalized,
    ) ||
    /(?:[-~〜(（\[][^-)）\]~〜]*(?:\bmix\b|\bver\.?\b|\bversion\b|\bedit\b|\barrange\b|ばーじょん|バージョン)[^-)）\]~〜]*[-~〜)）\]])/i.test(
      normalized,
    )
  ) {
    return 'remix';
  }
  return 'original';
}

/** バージョン表記（-remix-, (Acoustic Ver.), -The Front Line Covers- 等）を除いた原曲ベースタイトルを抽出する */
export function extractBaseTitle(title: string): string {
  const cleaned = title
    .normalize('NFKC')
    // 先に括弧囲いのバージョン表記（例: "(Acoustic Ver.)", "(short ver.)", "(2015 ver.)"）を除去する
    .replace(
      /\s*[([（]\s*[^)\]）]*(?:remix|re-mix|rmx|mix|acoustic|unplugged|short|cover|covers|ver\.?|version|edit|arrange|redecorate|mixed\s*up|リミックス|アコースティック|ショート|カバー)[^)\]）]*[)\]）]\s*$/i,
      '',
    )
    // 次に空白区切りのハイフン／波ダッシュ表記（例: " -remix-", " 〜...mix〜", " -The Front Line Covers-"）を除去する
    // 曲名内のハイフン（例: "Re-sublimity"）を誤除去しないよう直前の空白を必須にする
    .replace(
      /\s+[-~〜]\s*[^-~〜]*(?:remix|re-mix|rmx|mix|acoustic|unplugged|short|cover|covers|ver\.?|version|edit|arrange|redecorate|mixed\s*up|リミックス|アコースティック|ショート|カバー|りでこれいと|リデコレイト|ばーじょん|バージョン)[^-~〜]*[-~〜]?\s*$/i,
      '',
    )
    .trim();

  return normalizeTrackTitle(cleaned || title);
}

/** ASCII スラッグ化（非 ASCII 文字列は決定論的ハッシュで補完） */
function toDeterministicSlug(input: string): string {
  const ascii = input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (ascii.length >= 2 && /^[\x20-\x7e]+$/.test(input.normalize('NFKC'))) {
    return ascii.slice(0, 48);
  }

  const hash = createHash('sha256')
    .update(input.normalize('NFKC').trim().toLowerCase())
    .digest('hex')
    .slice(0, 8);
  return ascii ? `${ascii.slice(0, 24)}-${hash}` : hash;
}

/** 楽曲の決定論的 ID を生成する */
export function generateTrackId(
  artists: string[],
  title: string,
  versionType: TrackVersionType,
): string {
  const primaryArtist = artists[0] ?? 'unknown';
  const profile = findIveVocalistProfile(primaryArtist);
  const artistSlug = toDeterministicSlug(profile?.romaji ?? primaryArtist);
  const titleSlug = toDeterministicSlug(title);
  const suffix = versionType === 'original' ? '' : `-${versionType}`;
  return `ive-${artistSlug}-${titleSlug}${suffix}`;
}

/** 文字列配列を空要素除外＆重複排除して結合する */
function uniqueStrings(values: Array<string | undefined>): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const val of values) {
    const trimmed = val?.trim();
    if (!trimmed) continue;
    const key = trimmed.normalize('NFKC').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

/** アルバム一覧をタイトル基準で重複排除マージする */
function mergeAlbums(
  first: AlbumInfo[],
  second: AlbumInfo[],
): AlbumInfo[] {
  const byTitle = new Map<string, AlbumInfo>();
  for (const album of [...first, ...second]) {
    const title = album.title.trim();
    if (!title) continue;
    const key = title.normalize('NFKC').toLowerCase();
    const existing = byTitle.get(key);
    if (!existing) {
      byTitle.set(key, album.year ? { title, year: album.year } : { title });
    } else if (!existing.year && album.year) {
      byTitle.set(key, { title: existing.title, year: album.year });
    }
  }
  return [...byTitle.values()];
}

/** プラットフォーム直リンクの妥当性を検証する */
function isValidPlatformLink(
  platform: StreamingPlatform,
  link: PlatformLink | undefined,
): link is PlatformLink {
  if (!link || !link.verified) return false;
  return platform === 'spotify'
    ? isValidSpotifyTrackUrl(link.url)
    : isValidYouTubeMusicUrl(link.url);
}

/** 配信状態の優先順位（available > unreleased > unverified） */
function availabilityRank(state: AvailabilityState): number {
  switch (state) {
    case 'available':
      return 3;
    case 'unreleased':
      return 2;
    case 'unverified':
      return 1;
  }
}

/** 配信状態とリンクの整合性を正規化する */
function sanitizePlatformEntry(
  platform: StreamingPlatform,
  state: AvailabilityState | undefined,
  link: PlatformLink | undefined,
): { state: AvailabilityState; link?: PlatformLink } {
  const resolvedState = state ?? 'unverified';
  if (resolvedState === 'available') {
    if (isValidPlatformLink(platform, link)) {
      return { state: 'available', link };
    }
    return { state: 'unverified', link: undefined };
  }
  return { state: resolvedState, link: undefined };
}

/** RawTrackCandidate を検証済みの TrackRecord 初期形へ正規化する */
function toTrackRecord(raw: RawTrackCandidate): TrackRecord {
  const title = raw.title.trim();
  const titleNorm = raw.titleNorm?.trim() || normalizeTrackTitle(title);
  const versionType = detectVersionType(title, raw.versionType);

  const artists = uniqueStrings(
    raw.artists.map((artist) => {
      const profile = findIveVocalistProfile(artist);
      return profile ? profile.canonical : artist;
    }),
  );

  const artistRomaji = uniqueStrings([
    ...(raw.artistRomaji ?? []),
    ...artists.map((artist) => {
      const profile = findIveVocalistProfile(artist);
      return profile ? profile.romaji : artist;
    }),
  ]);

  const id = raw.id?.trim() || generateTrackId(artists, title, versionType);

  const spotify = sanitizePlatformEntry(
    'spotify',
    raw.availability?.spotify,
    raw.links?.spotify,
  );
  const youtubeMusic = sanitizePlatformEntry(
    'youtubeMusic',
    raw.availability?.youtubeMusic,
    raw.links?.youtubeMusic,
  );

  const links: TrackRecord['links'] = {};
  if (spotify.link) links.spotify = spotify.link;
  if (youtubeMusic.link) links.youtubeMusic = youtubeMusic.link;

  return {
    id,
    title,
    titleNorm,
    titleKana: raw.titleKana?.trim() ?? '',
    titleRomaji: raw.titleRomaji?.trim() ?? '',
    aliases: uniqueStrings(raw.aliases ?? []),
    artists,
    artistRomaji,
    composers: uniqueStrings(raw.composers ?? []),
    arrangers: uniqueStrings(raw.arrangers ?? []),
    tieUp: raw.tieUp ?? null,
    albums: mergeAlbums(raw.albums ?? [], []),
    versionType,
    parentId: raw.parentId ?? null,
    availability: {
      spotify: spotify.state,
      youtubeMusic: youtubeMusic.state,
    },
    links,
  };
}

/** タイアップ情報をマージする（isR18 は安全側 true を保持） */
function mergeTieUp(
  base: TieUpInfo | null,
  incoming: TieUpInfo | null,
): TieUpInfo | null {
  if (!base) return incoming;
  if (!incoming) return base;
  return {
    title: base.title || incoming.title,
    category: base.category,
    ...(base.role ?? incoming.role ? { role: base.role ?? incoming.role } : {}),
    isR18: base.isR18 || incoming.isR18,
  };
}

/** 同一楽曲の 2 レコードを決定論的に統合する */
function mergeTwoRecords(base: TrackRecord, incoming: TrackRecord): TrackRecord {
  const pickPlatform = (platform: StreamingPlatform) => {
    const baseState = base.availability[platform];
    const incState = incoming.availability[platform];
    const baseLink = base.links[platform];
    const incLink = incoming.links[platform];

    if (availabilityRank(incState) > availabilityRank(baseState)) {
      return sanitizePlatformEntry(platform, incState, incLink);
    }
    return sanitizePlatformEntry(platform, baseState, baseLink);
  };

  const spotify = pickPlatform('spotify');
  const youtubeMusic = pickPlatform('youtubeMusic');

  const links: TrackRecord['links'] = {};
  if (spotify.link) links.spotify = spotify.link;
  if (youtubeMusic.link) links.youtubeMusic = youtubeMusic.link;

  return {
    id: base.id,
    title: base.title,
    titleNorm: base.titleNorm,
    titleKana: base.titleKana || incoming.titleKana,
    titleRomaji: base.titleRomaji || incoming.titleRomaji,
    aliases: uniqueStrings([...base.aliases, ...incoming.aliases]),
    artists: uniqueStrings([...base.artists, ...incoming.artists]),
    artistRomaji: uniqueStrings([...base.artistRomaji, ...incoming.artistRomaji]),
    composers: uniqueStrings([...base.composers, ...incoming.composers]),
    arrangers: uniqueStrings([...base.arrangers, ...incoming.arrangers]),
    tieUp: mergeTieUp(base.tieUp, incoming.tieUp),
    albums: mergeAlbums(base.albums, incoming.albums),
    versionType: base.versionType,
    parentId: base.parentId ?? incoming.parentId,
    availability: {
      spotify: spotify.state,
      youtubeMusic: youtubeMusic.state,
    },
    links,
  };
}

/** data/overrides.json のパッチを単一楽曲レコードへ最優先適用する */
function applyOverridePatch(
  track: TrackRecord,
  patch: TrackOverridePatch,
): TrackRecord {
  const nextTitle = patch.title?.trim() ?? track.title;
  const nextTitleNorm =
    patch.titleNorm?.trim() ??
    (patch.title ? normalizeTrackTitle(nextTitle) : track.titleNorm);

  const resolveOverriddenPlatform = (platform: StreamingPlatform) => {
    const patchedState = patch.availability?.[platform];
    const patchedLink = patch.links?.[platform];

    if (patchedState !== undefined) {
      if (patchedState === 'available') {
        return sanitizePlatformEntry(
          platform,
          'available',
          patchedLink ?? track.links[platform],
        );
      }
      // 明示的に unreleased / unverified が指定された場合、古い自動リンクを消去する
      return { state: patchedState, link: undefined };
    }

    if (patchedLink !== undefined) {
      return sanitizePlatformEntry(
        platform,
        patchedLink.verified ? 'available' : track.availability[platform],
        patchedLink,
      );
    }

    return sanitizePlatformEntry(
      platform,
      track.availability[platform],
      track.links[platform],
    );
  };

  const spotify = resolveOverriddenPlatform('spotify');
  const youtubeMusic = resolveOverriddenPlatform('youtubeMusic');
  const nextLinks: TrackRecord['links'] = {};
  if (spotify.link) nextLinks.spotify = spotify.link;
  if (youtubeMusic.link) nextLinks.youtubeMusic = youtubeMusic.link;

  return {
    ...track,
    title: nextTitle,
    titleNorm: nextTitleNorm,
    titleKana: patch.titleKana ?? track.titleKana,
    titleRomaji: patch.titleRomaji ?? track.titleRomaji,
    // エイリアスは既存の別名を保持しつつ手動追加分を統合する
    aliases: patch.aliases
      ? uniqueStrings([...track.aliases, ...patch.aliases])
      : track.aliases,
    artists: patch.artists ? uniqueStrings(patch.artists) : track.artists,
    artistRomaji: patch.artistRomaji
      ? uniqueStrings(patch.artistRomaji)
      : track.artistRomaji,
    composers: patch.composers
      ? uniqueStrings(patch.composers)
      : track.composers,
    arrangers: patch.arrangers
      ? uniqueStrings(patch.arrangers)
      : track.arrangers,
    tieUp: patch.tieUp !== undefined ? patch.tieUp : track.tieUp,
    albums: patch.albums ?? track.albums,
    versionType: patch.versionType ?? track.versionType,
    parentId: patch.parentId !== undefined ? patch.parentId : track.parentId,
    availability: {
      spotify: spotify.state,
      youtubeMusic: youtubeMusic.state,
    },
    links: nextLinks,
  };
}

/** 同一曲の派生バージョン（remix / short / acoustic / cover）に原曲の parentId を紐づける */
function linkVariantParentIds(records: TrackRecord[]): TrackRecord[] {
  // (主アーティスト正規化名 + ベースタイトル) ごとに原曲 ID を特定する
  const originalIdByGroup = new Map<string, string>();

  const makeGroupKey = (record: TrackRecord): string => {
    const primaryArtist = (record.artists[0] ?? '')
      .normalize('NFKC')
      .toLowerCase();
    const baseTitle = extractBaseTitle(record.title);
    return `${primaryArtist}::${baseTitle}`;
  };

  for (const record of records) {
    if (record.versionType === 'original') {
      const key = makeGroupKey(record);
      if (!originalIdByGroup.has(key)) {
        originalIdByGroup.set(key, record.id);
      }
    }
  }

  return records.map((record) => {
    if (record.versionType === 'original' || record.parentId !== null) {
      return record;
    }
    const parentCandidate = originalIdByGroup.get(makeGroupKey(record));
    if (parentCandidate && parentCandidate !== record.id) {
      return {
        ...record,
        parentId: parentCandidate,
      };
    }
    return record;
  });
}

export interface MergeCatalogOptions {
  /** データベーススキーマバージョン（デフォルト 1） */
  version?: number;
  /** 生成日時（ISO 8601、省略時は現在時刻） */
  generatedAt?: string;
}

/**
 * 複数ソースの生楽曲候補を統合・重複排除・バージョン紐づけし、
 * 最終段で data/overrides.json を最優先適用して検証済み TrackDatabase を返す
 */
export function mergeCatalog(
  rawTracks: RawTrackCandidate[],
  overridesFile?: TrackOverridesFile,
  options: MergeCatalogOptions = {},
): TrackDatabase {
  const byId = new Map<string, TrackRecord>();
  const idByArtistAndTitle = new Map<string, string>();

  const makeDedupeKey = (record: TrackRecord): string => {
    const primaryArtist = (record.artists[0] ?? '')
      .normalize('NFKC')
      .toLowerCase();
    // 波ダッシュ・ハイフンの差や前後空白のゆれを吸収する（例: "〜comment...〜" vs "–comment...–"）
    const canonicalTitleKey = record.titleNorm
      .replace(/\s*[~-]\s*/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
    return `${primaryArtist}::${canonicalTitleKey}`;
  };

  // 1. 自動収集・シード候補の正規化と重複統合
  for (const raw of rawTracks) {
    const normalized = toTrackRecord(raw);
    const dedupeKey = makeDedupeKey(normalized);
    const existingId = byId.has(normalized.id)
      ? normalized.id
      : idByArtistAndTitle.get(dedupeKey);

    if (existingId && byId.has(existingId)) {
      const merged = mergeTwoRecords(byId.get(existingId)!, normalized);
      byId.set(existingId, merged);
      idByArtistAndTitle.set(dedupeKey, existingId);
    } else {
      byId.set(normalized.id, normalized);
      idByArtistAndTitle.set(dedupeKey, normalized.id);
    }
  }

  // 2. manualTracks の追加・上書き（人間キュレーション曲）
  for (const manualTrack of overridesFile?.manualTracks ?? []) {
    byId.set(manualTrack.id, { ...manualTrack });
    idByArtistAndTitle.set(makeDedupeKey(manualTrack), manualTrack.id);
  }

  // 3. バージョン違い（remix / short / acoustic / cover）の parentId 自動紐づけ
  const linked = linkVariantParentIds([...byId.values()]);
  const linkedMap = new Map(linked.map((track) => [track.id, track]));

  // 4. data/overrides.json の手動パッチを最終段で適用（再ビルド時も人間の修正を保持）
  for (const [trackId, patch] of Object.entries(overridesFile?.overrides ?? {})) {
    const target = linkedMap.get(trackId);
    if (!target) {
      continue;
    }
    linkedMap.set(trackId, applyOverridePatch(target, patch));
  }

  // 5. 原曲優先・決定論的ソート（親の原曲が必ず派生バージョンより先に出現する）
  const versionOrder: Record<TrackVersionType, number> = {
    original: 0,
    remix: 1,
    acoustic: 2,
    short: 3,
    cover: 4,
  };

  const sortedTracks = [...linkedMap.values()].sort((a, b) => {
    const groupA = a.parentId ?? a.id;
    const groupB = b.parentId ?? b.id;
    if (groupA !== groupB) {
      return groupA.localeCompare(groupB);
    }
    if ((a.parentId === null) !== (b.parentId === null)) {
      return a.parentId === null ? -1 : 1;
    }
    if (versionOrder[a.versionType] !== versionOrder[b.versionType]) {
      return versionOrder[a.versionType] - versionOrder[b.versionType];
    }
    return a.id.localeCompare(b.id);
  });

  const db: TrackDatabase = {
    version: options.version ?? 1,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    tracks: sortedTracks,
  };

  return validateTrackDatabase(db);
}
