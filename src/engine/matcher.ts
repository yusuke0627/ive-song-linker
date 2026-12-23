/**
 * ブラウザ内「雑コピペ」複数曲仕分け＆あいまい検索エンジン
 *
 * - 事前構築済み TrackDatabase をメモリ内で軽量インデックス化（DB参照単位でキャッシュ）
 * - 正式名・かな・ローマ字・エイリアス・サブタイトル省略・タイアップ作品名・軽微なタイポに対応
 * - アーティスト共起ブースト、原曲優先（リミックス等は alternatives へ格納）
 * - 短タイトル誤爆防止（Review Focus #1）、重複＆重なりスパン排除（Review Focus #2）、
 *   10,000文字超＆ノイズ入力の高速安全処理（Review Focus #5）を保証する
 */

import type { TrackDatabase, TrackRecord } from '../types/track';
import {
  normalizeForSearch,
  normalizeText,
  toCompactSearchKey,
} from './normalize';
import { buildFallbackSearchLinks } from './searchLinks';
import {
  buildDictionaryTrie,
  scanDictionarySpans,
  segmentLines,
  splitDelimitedSpan,
  splitPrimaryDelimitedSpan,
  type DictionaryEntry,
  type DictionaryEntryKind,
  type DictionaryTrie,
  type TextSpan,
} from './segment';

/** マッチ理由の種別 */
export type MatchReason = 'exact' | 'alias' | 'substring' | 'fuzzy' | 'tieUp';

/** 特定された1楽曲の結果 */
export interface MatchedTrack {
  /** 最有力候補の楽曲レコード */
  track: TrackRecord;
  /** 入力テキスト内でヒットした表現 */
  matchedText: string;
  /** マッチ信頼度（0.0 〜 1.0） */
  confidence: number;
  /** マッチ理由 */
  matchReason: MatchReason;
  /** 同名異曲・別バージョン・同一タイアップ曲などの次点候補 */
  alternatives: TrackRecord[];
}

/** DB に一致しなかったものの曲名らしい未特定断片 */
export interface UnmatchedFragment {
  /** 未特定テキスト断片 */
  text: string;
  /** 安全にエンコードされた YouTube 検索 URL（確定歌手名があれば「歌手名 + 断片」を使用） */
  youtubeSearchUrl: string;
  /** 入力全体から単一に確定できた推定歌手名（未確定時は省略） */
  inferredArtist?: string;
}

/** 仕分けエンジンの出力全体 */
export interface ParseResult {
  /** 重複排除済みの特定楽曲一覧（入力出現順） */
  matches: MatchedTrack[];
  /** 未特定候補一覧（単なる感想文・ノイズは除外済み） */
  unmatched: UnmatchedFragment[];
  /** 入力全体から矛盾なく単一に確定できた歌手名（複数・不明時は null） */
  resolvedArtist: string | null;
  /** 処理所要時間（ミリ秒） */
  elapsedMs: number;
}

/** 巨大入力に対する安全上限文字数（共有リンクの対象文字数上限としても共用する） */
export const MAX_INPUT_CHARS = 50_000;

/** ファジー検索にかける未特定候補の上限数 */
const MAX_FUZZY_PROBES = 80;

/** 未特定候補の最大返却件数 */
const MAX_UNMATCHED_ITEMS = 50;

/** リミックスや別バージョンを明示するキーワード */
const VARIANT_HINT_PATTERN =
  /(?:remix|リミックス|short|ショート|acoustic|アコースティック|cover|カバー|arrange|アレンジ)/i;

/** 純粋な英数字・記号のみの文字列判定（短タイトル判定用） */
const PURE_ASCII_TERM_PATTERN = /^[a-z0-9\s\-_']+$/;

/** 末尾の感想コメントや矢印注釈を切り離すパターン */
const TRAILING_COMMENTARY_PATTERN =
  /\s*(?:[←⇐→⇒]|\/\/|※|（[^）]*）|\([^)]*\))\s*.*$/;

/** 一般的なチャット・挨拶・感想文を判定する日本語ノイズ語句 */
const JAPANESE_CHATTER_PATTERN =
  /(?:おはよう|こんにちは|こんばんは|お疲れ|ありがとう|よろしく|おすすめ|オススメ|貼っとく|貼ります|聴いて|聞いて|選べない|最高すぎ|神曲すぎ|名曲すぎ|懐かしい|泣ける|鳥肌|リピート|作業用|プレイリスト|まとめ|でした|ます$|ました|ですね|ですよ|だよ$|だね$|かな$|かも$|だけど|けれど|ほんと|本当|マジ|まじ|めっちゃ|ヤバい|やばい|エモい|えもい|いいよね|ばっかり|ランキング|個人的|紹介|ツイート|ポスト|頑張ろう|がんばろう|過ごした|行ったよ)/;

/** 一般的な英語チャット・感想文を判定するパターン */
const ENGLISH_CHATTER_PATTERN =
  /\b(?:this is|here are|my favorite|hope you|check out|thanks for|listening to|great song|great playlist|legendary singer|love the|good morning|hello everyone|no skips|with no)\b/i;

/** 意味のある文字（漢字・かな・カナ・英数字）を1文字以上含むか */
const HAS_MEANINGFUL_CHAR_PATTERN = /[\p{L}\p{N}]/u;

/** 楽曲 DB ごとの事前構築インデックス */
interface TrackSearchIndex {
  trackCount: number;
  trackById: Map<string, TrackRecord>;
  childrenByParentId: Map<string, TrackRecord[]>;
  exactMap: Map<string, DictionaryEntry[]>;
  compactMap: Map<string, DictionaryEntry[]>;
  trie: DictionaryTrie;
  /** キー長ごとにバケット化したファジー検索用エントリ */
  fuzzyBucketsByLength: Map<number, DictionaryEntry[]>;
  /** アーティスト別の短タイトルエントリ（長文内「アーティストの短タイトル」検出用） */
  shortEntriesByArtist: Map<string, DictionaryEntry[]>;
  artistNamesSorted: string[];
  knownArtistSet: Set<string>;
  /** 正規化アーティストキーから代表表示名（例: "mami kawada" -> "川田まみ"）へのマップ */
  canonicalArtistByKey: Map<string, string>;
  trackArtistKeys: Map<string, Set<string>>;
}

/** TrackDatabase インスタンス単位のインデックスキャッシュ */
const indexCache = new WeakMap<TrackDatabase, TrackSearchIndex>();

/** 候補一致の評価情報 */
interface ScoredCandidate {
  track: TrackRecord;
  matchReason: MatchReason;
  baseConfidence: number;
  rankScore: number;
  explicitVariantMatch: boolean;
  tieUpTitleNorm: string | null;
}

/** 入力内での1件のマッチイベント */
interface MatchOccurrence {
  order: number;
  lineIndex: number;
  matchedText: string;
  candidates: ScoredCandidate[];
  isTieUpOnly: boolean;
  tieUpTitleNorm: string | null;
}

/** 未特定候補の収集バッファ要素 */
interface RawUnmatched {
  text: string;
  hadBullet: boolean;
  isQuoted: boolean;
}

/** ASCII 英数字かどうか */
function isAsciiWordChar(ch: string | undefined): boolean {
  if (!ch) {
    return false;
  }
  const code = ch.charCodeAt(0);
  return (code >= 0x61 && code <= 0x7a) || (code >= 0x30 && code <= 0x39);
}

/**
 * 短タイトル誤爆ガード（Review Focus #1）対象かどうかを判定する。
 * - ASCII/英数のみの語句: 4文字以下（a, no, Wing, days, SEED 等）
 * - 日本語を含む語句: 2文字以下（羽, はね 等。4文字の特徴的な邦題「緋色の空」「涙の誓い」は除外）
 */
function isShortTerm(termNorm: string): boolean {
  if (!termNorm) {
    return true;
  }
  if (PURE_ASCII_TERM_PATTERN.test(termNorm)) {
    return termNorm.length <= 4;
  }
  return termNorm.length <= 2;
}

/**
 * サブタイトル（〜...〜, ~...~, -...-, (...)）を除いた主タイトル部分を抽出する。
 */
function extractSubtitlePrefix(title: string): string | null {
  const norm = normalizeText(title);
  const splitIdx = norm.search(/\s*(?:~|\s-\S|\s\()/);
  if (splitIdx <= 0) {
    return null;
  }
  const prefix = norm.slice(0, splitIdx).trim();
  if (!prefix || prefix === norm || prefix.length < 4) {
    return null;
  }
  return prefix;
}

/** 辞書エントリ種別ごとの優先度 */
function getEntryPriority(kind: DictionaryEntryKind, track: TrackRecord): number {
  const originalBonus = track.versionType === 'original' ? 10 : 0;
  switch (kind) {
    case 'title':
      return 100 + originalBonus;
    case 'kana':
    case 'romaji':
      return 90 + originalBonus;
    case 'alias':
      return 85 + originalBonus;
    case 'subtitlePrefix':
      return 80 + originalBonus;
    case 'tieUp':
      return 50 + originalBonus + (track.tieUp?.role === 'OP' ? 5 : 0);
  }
}

/**
 * TrackDatabase から検索用インデックスを構築する（WeakMap キャッシュ付き）。
 */
function getOrBuildIndex(db: TrackDatabase): TrackSearchIndex {
  const cached = indexCache.get(db);
  if (cached && cached.trackCount === db.tracks.length) {
    return cached;
  }

  const trackById = new Map<string, TrackRecord>();
  const childrenByParentId = new Map<string, TrackRecord[]>();
  const exactMap = new Map<string, DictionaryEntry[]>();
  const compactMap = new Map<string, DictionaryEntry[]>();
  const allEntries: DictionaryEntry[] = [];
  const fuzzyBucketsByLength = new Map<number, DictionaryEntry[]>();
  const shortEntriesByArtist = new Map<string, DictionaryEntry[]>();
  const knownArtistSet = new Set<string>();
  const canonicalArtistByKey = new Map<string, string>();
  const trackArtistKeys = new Map<string, Set<string>>();

  const seenEntryKeys = new Set<string>();

  const registerEntry = (
    rawTerm: string,
    track: TrackRecord,
    kind: DictionaryEntryKind,
    forceShort: boolean,
    artistKeySet: Set<string>,
  ): void => {
    const trimmed = rawTerm.trim();
    if (!trimmed) {
      return;
    }

    const norm = normalizeText(trimmed);
    const key = normalizeForSearch(trimmed);
    if (!key) {
      return;
    }

    const dedupeKey = `${track.id}\0${kind}\0${key}`;
    if (seenEntryKeys.has(dedupeKey)) {
      return;
    }
    seenEntryKeys.add(dedupeKey);

    const entryIsShort = forceShort || isShortTerm(norm);
    const entry: DictionaryEntry = {
      key,
      rawTerm: trimmed,
      trackId: track.id,
      kind,
      isShort: entryIsShort,
      priority: getEntryPriority(kind, track),
    };

    allEntries.push(entry);

    const bucket = exactMap.get(key);
    if (bucket) {
      bucket.push(entry);
    } else {
      exactMap.set(key, [entry]);
    }

    if (entryIsShort) {
      for (const artistKey of artistKeySet) {
        const list = shortEntriesByArtist.get(artistKey);
        if (list) {
          list.push(entry);
        } else {
          shortEntriesByArtist.set(artistKey, [entry]);
        }
      }
      return;
    }

    // スペース・ハイフン差を吸収するコンパクトインデックス（6文字以上かつ非短タイトルのみ）
    const compactKey = toCompactSearchKey(trimmed);
    if (compactKey.length >= 6 && compactKey !== key) {
      const compactBucket = compactMap.get(compactKey);
      if (compactBucket) {
        compactBucket.push(entry);
      } else {
        compactMap.set(compactKey, [entry]);
      }
    }

    if (kind !== 'tieUp' && key.length >= 4) {
      const lenBucket = fuzzyBucketsByLength.get(key.length);
      if (lenBucket) {
        lenBucket.push(entry);
      } else {
        fuzzyBucketsByLength.set(key.length, [entry]);
      }
    }
  };

  for (const track of db.tracks) {
    trackById.set(track.id, track);

    if (track.parentId) {
      const siblings = childrenByParentId.get(track.parentId);
      if (siblings) {
        siblings.push(track);
      } else {
        childrenByParentId.set(track.parentId, [track]);
      }
    }

    const artistKeySet = new Set<string>();
    for (let i = 0; i < track.artists.length; i++) {
      const rawArtist = track.artists[i]?.trim();
      if (rawArtist) {
        const artistKey = normalizeForSearch(rawArtist);
        if (artistKey) {
          artistKeySet.add(artistKey);
          knownArtistSet.add(artistKey);
          if (!canonicalArtistByKey.has(artistKey)) {
            canonicalArtistByKey.set(artistKey, rawArtist);
          }
        }
      }

      const rawRomaji = track.artistRomaji[i]?.trim();
      if (rawRomaji) {
        const romajiKey = normalizeForSearch(rawRomaji);
        if (romajiKey) {
          artistKeySet.add(romajiKey);
          knownArtistSet.add(romajiKey);
          if (!canonicalArtistByKey.has(romajiKey)) {
            canonicalArtistByKey.set(romajiKey, rawArtist || rawRomaji);
          }
        }
      }
    }

    // artistRomaji が artists より多い場合も正規化キーと代表表示名を登録する
    for (let i = track.artists.length; i < track.artistRomaji.length; i++) {
      const rawRomaji = track.artistRomaji[i]?.trim();
      if (!rawRomaji) {
        continue;
      }
      const romajiKey = normalizeForSearch(rawRomaji);
      if (romajiKey) {
        artistKeySet.add(romajiKey);
        knownArtistSet.add(romajiKey);
        if (!canonicalArtistByKey.has(romajiKey)) {
          const singlePrimary =
            track.artists.length === 1 ? track.artists[0]?.trim() : undefined;
          canonicalArtistByKey.set(romajiKey, singlePrimary || rawRomaji);
        }
      }
    }
    trackArtistKeys.set(track.id, artistKeySet);

    const primaryTitleNorm = normalizeText(track.titleNorm || track.title);
    const trackIsShort = isShortTerm(primaryTitleNorm);

    registerEntry(track.title, track, 'title', trackIsShort, artistKeySet);
    if (track.titleNorm) {
      registerEntry(track.titleNorm, track, 'title', trackIsShort, artistKeySet);
    }
    if (track.titleKana) {
      registerEntry(track.titleKana, track, 'kana', trackIsShort, artistKeySet);
    }
    if (track.titleRomaji) {
      registerEntry(track.titleRomaji, track, 'romaji', trackIsShort, artistKeySet);
    }

    const subtitlePrefix = extractSubtitlePrefix(track.title);
    if (subtitlePrefix) {
      registerEntry(
        subtitlePrefix,
        track,
        'subtitlePrefix',
        trackIsShort,
        artistKeySet,
      );
    }

    for (const alias of track.aliases) {
      registerEntry(alias, track, 'alias', trackIsShort, artistKeySet);
    }

    if (track.tieUp?.title) {
      registerEntry(track.tieUp.title, track, 'tieUp', false, artistKeySet);
      const tieUpPrefix = extractSubtitlePrefix(track.tieUp.title);
      if (tieUpPrefix) {
        registerEntry(tieUpPrefix, track, 'tieUp', false, artistKeySet);
      }
    }
  }

  // 短タイトル候補も最長優先で並べておく
  for (const list of shortEntriesByArtist.values()) {
    list.sort((a, b) => b.key.length - a.key.length || b.priority - a.priority);
  }

  const artistNamesSorted = Array.from(knownArtistSet).sort(
    (a, b) => b.length - a.length,
  );

  const built: TrackSearchIndex = {
    trackCount: db.tracks.length,
    trackById,
    childrenByParentId,
    exactMap,
    compactMap,
    trie: buildDictionaryTrie(allEntries),
    fuzzyBucketsByLength,
    shortEntriesByArtist,
    artistNamesSorted,
    knownArtistSet,
    canonicalArtistByKey,
    trackArtistKeys,
  };

  indexCache.set(db, built);
  return built;
}

/**
 * 指定アーティスト候補一覧の中から、テキスト中に境界付きで出現するアーティストを検出する。
 */
function detectArtistsFromCandidates(
  text: string,
  candidateArtistKeys: Iterable<string>,
): Set<string> {
  const found = new Set<string>();
  if (!text) {
    return found;
  }

  // ハッシュタグ内のアーティスト名（例: #KOTOKO）もヒントとして拾えるように # のみ外す
  const norm = normalizeForSearch(text.replace(/#/g, ' '));
  if (!norm) {
    return found;
  }

  for (const artistKey of candidateArtistKeys) {
    let searchFrom = 0;
    while (searchFrom < norm.length) {
      const pos = norm.indexOf(artistKey, searchFrom);
      if (pos === -1) {
        break;
      }

      const end = pos + artistKey.length;
      const startOk =
        !isAsciiWordChar(artistKey[0]) || !isAsciiWordChar(norm[pos - 1]);
      const endOk =
        !isAsciiWordChar(artistKey[artistKey.length - 1]) ||
        !isAsciiWordChar(norm[end]);

      if (startOk && endOk) {
        found.add(artistKey);
        break;
      }

      searchFrom = pos + 1;
    }
  }

  return found;
}

/**
 * 上限距離付きの高速レーベンシュタイン距離計算（早期打ち切り対応）。
 * 距離が maxDist を超えた場合は maxDist + 1 を返す。
 */
function boundedLevenshtein(a: string, b: string, maxDist: number): number {
  const lenA = a.length;
  const lenB = b.length;

  if (Math.abs(lenA - lenB) > maxDist) {
    return maxDist + 1;
  }
  if (a === b) {
    return 0;
  }
  if (lenA === 0) {
    return lenB <= maxDist ? lenB : maxDist + 1;
  }
  if (lenB === 0) {
    return lenA <= maxDist ? lenA : maxDist + 1;
  }

  let prev = new Int32Array(lenB + 1);
  let curr = new Int32Array(lenB + 1);

  for (let j = 0; j <= lenB; j++) {
    prev[j] = j;
  }

  for (let i = 1; i <= lenA; i++) {
    curr[0] = i;
    let rowMin = curr[0]!;
    const chA = a.charCodeAt(i - 1);

    for (let j = 1; j <= lenB; j++) {
      const cost = chA === b.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j]! + 1;
      const ins = curr[j - 1]! + 1;
      const sub = prev[j - 1]! + cost;
      const best = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;
      curr[j] = best;
      if (best < rowMin) {
        rowMin = best;
      }
    }

    if (rowMin > maxDist) {
      return maxDist + 1;
    }

    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[lenB]!;
}

/**
 * エントリ一覧から候補スコアを計算して ScoredCandidate 配列に変換する。
 */
function scoreEntries(
  entries: readonly DictionaryEntry[],
  matchedText: string,
  index: TrackSearchIndex,
  localArtists: Set<string>,
  globalArtists: Set<string>,
  fromProseScan: boolean,
): ScoredCandidate[] {
  const explicitVariantText = VARIANT_HINT_PATTERN.test(matchedText);
  const bestByTrackId = new Map<string, ScoredCandidate>();

  for (const entry of entries) {
    const track = index.trackById.get(entry.trackId);
    if (!track) {
      continue;
    }

    let matchReason: MatchReason;
    let baseConfidence: number;

    switch (entry.kind) {
      case 'title':
        matchReason = fromProseScan ? 'substring' : 'exact';
        baseConfidence = fromProseScan ? 0.88 : 0.98;
        break;
      case 'kana':
      case 'romaji':
        matchReason = fromProseScan ? 'substring' : 'exact';
        baseConfidence = fromProseScan ? 0.86 : 0.94;
        break;
      case 'alias':
        matchReason = 'alias';
        baseConfidence = fromProseScan ? 0.87 : 0.9;
        break;
      case 'subtitlePrefix':
        matchReason = fromProseScan ? 'substring' : 'alias';
        baseConfidence = fromProseScan ? 0.84 : 0.88;
        break;
      case 'tieUp':
        matchReason = 'tieUp';
        baseConfidence = 0.75 + (track.tieUp?.role === 'OP' ? 0.03 : 0);
        break;
    }

    const trackArtists = index.trackArtistKeys.get(track.id);
    let artistBoost = 0;
    if (trackArtists) {
      let hasLocal = false;
      let hasGlobal = false;
      for (const key of trackArtists) {
        if (localArtists.has(key)) {
          hasLocal = true;
          break;
        }
        if (globalArtists.has(key)) {
          hasGlobal = true;
        }
      }
      if (hasLocal) {
        artistBoost = 0.12;
      } else if (hasGlobal) {
        artistBoost = 0.06;
      }
    }

    const explicitVariantMatch =
      explicitVariantText && track.versionType !== 'original';
    const originalBoost =
      track.versionType === 'original' ? 0.08 : explicitVariantMatch ? 0.1 : 0;

    const rankScore = baseConfidence + artistBoost + originalBoost;
    const candidate: ScoredCandidate = {
      track,
      matchReason,
      baseConfidence: Math.min(1, baseConfidence + artistBoost),
      rankScore,
      explicitVariantMatch,
      tieUpTitleNorm:
        entry.kind === 'tieUp' && track.tieUp?.title
          ? normalizeForSearch(track.tieUp.title)
          : null,
    };

    const existing = bestByTrackId.get(track.id);
    if (!existing || candidate.rankScore > existing.rankScore) {
      bestByTrackId.set(track.id, candidate);
    }
  }

  return Array.from(bestByTrackId.values());
}

/**
 * 完全一致（＋コンパクト一致）で候補を検索する。
 */
function lookupExact(
  text: string,
  index: TrackSearchIndex,
  allowShort: boolean,
): DictionaryEntry[] {
  const key = normalizeForSearch(text);
  if (!key) {
    return [];
  }

  const direct = index.exactMap.get(key);
  if (direct && direct.length > 0) {
    return allowShort ? direct : direct.filter((e) => !e.isShort);
  }

  const compactKey = toCompactSearchKey(text);
  if (compactKey.length >= 6) {
    const compact = index.compactMap.get(compactKey);
    if (compact && compact.length > 0) {
      return allowShort ? compact : compact.filter((e) => !e.isShort);
    }
  }

  return [];
}

/**
 * 「Wing / KOTOKO」「川田まみ - SEED」「KOTOKOの羽」「Wing (KOTOKO)」のような
 * 明示的なアーティスト＋曲名ペアを分解して照合する（短タイトル許可）。
 */
function tryArtistPairedMatch(
  text: string,
  index: TrackSearchIndex,
  candidateArtists: Set<string>,
  globalArtists: Set<string>,
): { matchedText: string; candidates: ScoredCandidate[] } | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 100 || candidateArtists.size === 0) {
    return null;
  }

  const localArtists = detectArtistsFromCandidates(trimmed, candidateArtists);
  if (localArtists.size === 0) {
    return null;
  }

  const pairCandidates: Array<{ titlePart: string; pairedArtists: Set<string> }> =
    [];

  // パターン1: 「Title (Artist)」/「Title（Artist）」
  const parenMatch = trimmed.match(/^(.+?)\s*[（(]\s*([^）)]+)\s*[）)]$/);
  if (parenMatch) {
    const insideArtists = detectArtistsFromCandidates(
      parenMatch[2]!,
      localArtists,
    );
    if (insideArtists.size > 0) {
      pairCandidates.push({
        titlePart: parenMatch[1]!.trim(),
        pairedArtists: insideArtists,
      });
    }
  }

  // パターン2: 「A / B」「A - B」「A : B」「A by B」
  const sepParts = trimmed.split(/\s*(?:[/／]|(?:\s[-–—]\s)|[:：]|\bby\b)\s*/i);
  if (sepParts.length === 2) {
    const left = sepParts[0]!.trim();
    const right = sepParts[1]!.trim();
    const leftKey = normalizeForSearch(left);
    const rightKey = normalizeForSearch(right);

    if (index.knownArtistSet.has(leftKey) && right) {
      pairCandidates.push({
        titlePart: right,
        pairedArtists: new Set([leftKey]),
      });
    } else if (index.knownArtistSet.has(rightKey) && left) {
      pairCandidates.push({
        titlePart: left,
        pairedArtists: new Set([rightKey]),
      });
    }
  }

  // パターン3: 「Artist の Title」/「Artist Title」（先頭または末尾に既知アーティスト名が直結）
  const norm = normalizeForSearch(trimmed);
  for (const artistKey of localArtists) {
    if (norm.startsWith(artistKey)) {
      const rest = norm.slice(artistKey.length).replace(/^(?:の|\s+)/, '').trim();
      if (rest && rest !== norm) {
        pairCandidates.push({
          titlePart: rest,
          pairedArtists: new Set([artistKey]),
        });
      }
    }
    if (norm.endsWith(artistKey)) {
      const rest = norm
        .slice(0, norm.length - artistKey.length)
        .replace(/(?:by|\s+)$/i, '')
        .trim();
      if (rest && rest !== norm) {
        pairCandidates.push({
          titlePart: rest,
          pairedArtists: new Set([artistKey]),
        });
      }
    }
  }

  for (const pair of pairCandidates) {
    const entries = lookupExact(pair.titlePart, index, true);
    if (entries.length === 0) {
      continue;
    }

    // 短タイトルの場合はペアになったアーティストと一致する楽曲のみ許可する
    const validEntries = entries.filter((entry) => {
      if (!entry.isShort) {
        return true;
      }
      const trackArtists = index.trackArtistKeys.get(entry.trackId);
      if (!trackArtists) {
        return false;
      }
      for (const artistKey of pair.pairedArtists) {
        if (trackArtists.has(artistKey)) {
          return true;
        }
      }
      return false;
    });

    if (validEntries.length === 0) {
      continue;
    }

    const combinedLocal = new Set([...localArtists, ...pair.pairedArtists]);
    const scored = scoreEntries(
      validEntries,
      trimmed,
      index,
      combinedLocal,
      globalArtists,
      false,
    );
    if (scored.length > 0) {
      return { matchedText: trimmed, candidates: scored };
    }
  }

  return null;
}

/**
 * 長文チャンク内にある「KOTOKOのWing」「川田まみのSEED」など、
 * 明示的な助詞「の」でアーティスト名と直結した短タイトル表現のみを安全に抽出する。
 * 英語の一般文（例: "KOTOKO is a legendary singer with no rival"）には一切反応しない。
 */
function scanInlineArtistPossessiveShorts(
  text: string,
  index: TrackSearchIndex,
  localArtists: Set<string>,
  globalArtists: Set<string>,
): Array<{ offset: number; matchedText: string; candidates: ScoredCandidate[] }> {
  if (localArtists.size === 0 || !text.includes('の')) {
    return [];
  }

  const norm = normalizeForSearch(text);
  const found: Array<{
    offset: number;
    matchedText: string;
    candidates: ScoredCandidate[];
  }> = [];

  for (const artistKey of localArtists) {
    const shortEntries = index.shortEntriesByArtist.get(artistKey);
    if (!shortEntries || shortEntries.length === 0) {
      continue;
    }

    const prefix = `${artistKey}の`;
    let searchFrom = 0;

    while (searchFrom < norm.length) {
      const idx = norm.indexOf(prefix, searchFrom);
      if (idx === -1) {
        break;
      }
      const startOk =
        !isAsciiWordChar(artistKey[0]) || !isAsciiWordChar(norm[idx - 1]);
      if (startOk) {
        const titleStart = idx + prefix.length;
        for (const entry of shortEntries) {
          if (!norm.startsWith(entry.key, titleStart)) {
            continue;
          }
          const titleEnd = titleStart + entry.key.length;
          const endOk =
            !isAsciiWordChar(entry.key[entry.key.length - 1]) ||
            !isAsciiWordChar(norm[titleEnd]);
          if (!endOk) {
            continue;
          }

          const matchedSnippet = `${artistKey}の${entry.rawTerm}`;
          const scored = scoreEntries(
            [entry],
            matchedSnippet,
            index,
            localArtists,
            globalArtists,
            false,
          );
          if (scored.length > 0) {
            found.push({
              offset: idx,
              matchedText: matchedSnippet,
              candidates: scored,
            });
            break;
          }
        }
      }
      searchFrom = idx + prefix.length;
    }
  }

  return found;
}

/**
 * 非短タイトル候補に対して長さバケット＋上限距離付きファジー検索を行う。
 */
function lookupFuzzy(
  text: string,
  index: TrackSearchIndex,
  localArtists: Set<string>,
  globalArtists: Set<string>,
): ScoredCandidate[] {
  const cleaned = text.replace(TRAILING_COMMENTARY_PATTERN, '').trim();
  const key = normalizeForSearch(cleaned);
  if (key.length < 4 || key.length > 60) {
    return [];
  }

  if (
    JAPANESE_CHATTER_PATTERN.test(cleaned) ||
    ENGLISH_CHATTER_PATTERN.test(cleaned)
  ) {
    return [];
  }

  const maxDist =
    key.length <= 5
      ? 1
      : key.length <= 10
        ? 2
        : Math.min(3, Math.floor(key.length * 0.25));

  const bestByTrackId = new Map<string, ScoredCandidate>();
  const explicitVariantText = VARIANT_HINT_PATTERN.test(cleaned);

  const minLen = Math.max(4, key.length - maxDist);
  const maxLen = key.length + maxDist;

  for (let len = minLen; len <= maxLen; len++) {
    const bucket = index.fuzzyBucketsByLength.get(len);
    if (!bucket) {
      continue;
    }

    for (const entry of bucket) {
      const dist = boundedLevenshtein(key, entry.key, maxDist);
      if (dist > maxDist) {
        continue;
      }

      const denom = Math.max(key.length, entry.key.length);
      const similarity = 1 - dist / denom;
      if (similarity < 0.75) {
        continue;
      }

      const track = index.trackById.get(entry.trackId);
      if (!track) {
        continue;
      }

      const trackArtists = index.trackArtistKeys.get(track.id);
      let artistBoost = 0;
      if (trackArtists) {
        for (const aKey of trackArtists) {
          if (localArtists.has(aKey)) {
            artistBoost = 0.12;
            break;
          }
          if (globalArtists.has(aKey)) {
            artistBoost = 0.06;
          }
        }
      }

      const baseConfidence = 0.55 + similarity * 0.2;
      const explicitVariantMatch =
        explicitVariantText && track.versionType !== 'original';
      const originalBoost =
        track.versionType === 'original' ? 0.08 : explicitVariantMatch ? 0.1 : 0;

      const candidate: ScoredCandidate = {
        track,
        matchReason: 'fuzzy',
        baseConfidence: Math.min(1, baseConfidence + artistBoost),
        rankScore: baseConfidence + artistBoost + originalBoost,
        explicitVariantMatch,
        tieUpTitleNorm: null,
      };

      const existing = bestByTrackId.get(track.id);
      if (!existing || candidate.rankScore > existing.rankScore) {
        bestByTrackId.set(track.id, candidate);
      }
    }
  }

  return Array.from(bestByTrackId.values());
}

/**
 * 未特定断片が「曲名らしき候補」かどうかを判定する（感想文・挨拶・アーティスト単体は除外）。
 */
function isPlausibleUnmatchedFragment(
  raw: RawUnmatched,
  index: TrackSearchIndex,
): boolean {
  const text = raw.text.trim();
  if (!text) {
    return false;
  }

  if (!HAS_MEANINGFUL_CHAR_PATTERN.test(text)) {
    return false;
  }

  const normKey = normalizeForSearch(text);
  if (normKey.length < 2) {
    return false;
  }

  if (
    index.knownArtistSet.has(normKey) ||
    normKey === "i've" ||
    normKey === "i've sound" ||
    normKey === 'ive' ||
    normKey === 'ive sound'
  ) {
    return false;
  }

  if (/^[\d\s.,:/\-!?！？。、~〜・]+$/.test(text)) {
    return false;
  }

  if (raw.isQuoted) {
    if (text.length > 50 || text.includes('。')) {
      return false;
    }
    return !JAPANESE_CHATTER_PATTERN.test(text);
  }

  if (text.length > 50 || text.includes('。')) {
    return false;
  }

  if (
    JAPANESE_CHATTER_PATTERN.test(text) ||
    ENGLISH_CHATTER_PATTERN.test(text)
  ) {
    return false;
  }

  if (raw.hadBullet) {
    return true;
  }

  if (/[!！?？]$/.test(text) && text.length > 15) {
    return false;
  }

  const wordCount = text.split(/\s+/).length;
  if (wordCount >= 6) {
    return false;
  }

  return true;
}

/**
 * 入力テキスト内で明示言及されたアーティストと特定済み楽曲のアーティストを突き合わせ、
 * 矛盾のない単一の確定アーティスト名を判定する。
 * 複数の異なるアーティストが検出された場合は誤付与防止のため null を返す。
 */
function resolveUnambiguousArtist(
  globalArtists: ReadonlySet<string>,
  matches: readonly MatchedTrack[],
  index: TrackSearchIndex,
): string | null {
  const canonicalArtists = new Set<string>();

  for (const artistKey of globalArtists) {
    const canonical = index.canonicalArtistByKey.get(artistKey);
    if (canonical) {
      canonicalArtists.add(canonical);
    }
  }

  for (const match of matches) {
    // アーティスト情報を持たない楽曲が混在している場合は単一確定とみなさない
    if (match.track.artists.length === 0) {
      return null;
    }
    for (const rawArtist of match.track.artists) {
      const trimmed = rawArtist.trim();
      if (!trimmed) {
        continue;
      }
      const key = normalizeForSearch(trimmed);
      const canonical = index.canonicalArtistByKey.get(key) ?? trimmed;
      canonicalArtists.add(canonical);
    }
  }

  if (canonicalArtists.size !== 1) {
    return null;
  }

  const [onlyArtist] = canonicalArtists;
  return onlyArtist ?? null;
}

/**
 * 雑コピペテキストを解析し、楽曲データベースと照合して仕分け結果を返す。
 */
export function parseAndMatchTracks(
  rawInput: string,
  db: TrackDatabase,
): ParseResult {
  const startMs = performance.now();

  if (!rawInput || !rawInput.trim()) {
    return {
      matches: [],
      unmatched: [],
      resolvedArtist: null,
      elapsedMs: performance.now() - startMs,
    };
  }

  const cappedInput =
    rawInput.length > MAX_INPUT_CHARS
      ? rawInput.slice(0, MAX_INPUT_CHARS)
      : rawInput;

  const index = getOrBuildIndex(db);
  const globalArtists = detectArtistsFromCandidates(
    cappedInput,
    index.artistNamesSorted,
  );
  const lines = segmentLines(cappedInput);

  if (lines.length === 0) {
    return {
      matches: [],
      unmatched: [],
      resolvedArtist: null,
      elapsedMs: performance.now() - startMs,
    };
  }

  const occurrences: MatchOccurrence[] = [];
  const rawUnmatchedList: RawUnmatched[] = [];
  let fuzzyProbeCount = 0;

  const pushOccurrence = (
    order: number,
    lineIndex: number,
    matchedText: string,
    candidates: ScoredCandidate[],
  ): void => {
    if (candidates.length === 0) {
      return;
    }
    const isTieUpOnly = candidates.every((c) => c.matchReason === 'tieUp');
    const tieUpTitleNorm = isTieUpOnly ? candidates[0]!.tieUpTitleNorm : null;
    occurrences.push({
      order,
      lineIndex,
      matchedText,
      candidates,
      isTieUpOnly,
      tieUpTitleNorm,
    });
  };

  for (const line of lines) {
    const lineBaseOrder = line.lineIndex * 100_000;
    // 全体に出現したアーティスト集合のみを各行で再確認するため O(1) で高速
    const localArtists = detectArtistsFromCandidates(
      line.cleanedLine,
      globalArtists,
    );
    let lineMatchedAny = false;

    // 1. 行全体の完全一致（単独行のため短タイトルも許可）
    if (line.quotedSpans.length === 0) {
      const wholeExact = lookupExact(line.cleanedLine, index, true);
      if (wholeExact.length > 0) {
        const scored = scoreEntries(
          wholeExact,
          line.cleanedLine,
          index,
          localArtists,
          globalArtists,
          false,
        );
        pushOccurrence(lineBaseOrder, line.lineIndex, line.cleanedLine, scored);
        continue;
      }

      // 2. 行全体の明示的アーティスト＋曲名ペア（例: Wing / KOTOKO, 川田まみ - SEED, KOTOKOの羽）
      const paired = tryArtistPairedMatch(
        line.cleanedLine,
        index,
        localArtists,
        globalArtists,
      );
      if (paired) {
        pushOccurrence(
          lineBaseOrder,
          line.lineIndex,
          paired.matchedText,
          paired.candidates,
        );
        continue;
      }
    }

    // 3. 明示的に引用符で囲まれたスパンを照合（短タイトル許可）
    for (const qSpan of line.quotedSpans) {
      const qExact = lookupExact(qSpan.text, index, true);
      if (qExact.length > 0) {
        const scored = scoreEntries(
          qExact,
          qSpan.text,
          index,
          localArtists,
          globalArtists,
          false,
        );
        pushOccurrence(
          lineBaseOrder + qSpan.start,
          line.lineIndex,
          qSpan.text,
          scored,
        );
        lineMatchedAny = true;
        continue;
      }

      const qPaired = tryArtistPairedMatch(
        qSpan.text,
        index,
        localArtists,
        globalArtists,
      );
      if (qPaired) {
        pushOccurrence(
          lineBaseOrder + qSpan.start,
          line.lineIndex,
          qPaired.matchedText,
          qPaired.candidates,
        );
        lineMatchedAny = true;
        continue;
      }

      const qScan = scanDictionarySpans(qSpan.text, index.trie);
      if (qScan.spans.length > 0) {
        for (const span of qScan.spans) {
          const scored = scoreEntries(
            span.entries,
            span.matchedText,
            index,
            localArtists,
            globalArtists,
            true,
          );
          pushOccurrence(
            lineBaseOrder + qSpan.start + span.origStart,
            line.lineIndex,
            span.matchedText,
            scored,
          );
        }
        lineMatchedAny = true;
        continue;
      }

      if (fuzzyProbeCount < MAX_FUZZY_PROBES) {
        fuzzyProbeCount += 1;
        const fuzzy = lookupFuzzy(
          qSpan.text,
          index,
          localArtists,
          globalArtists,
        );
        if (fuzzy.length > 0) {
          pushOccurrence(
            lineBaseOrder + qSpan.start,
            line.lineIndex,
            qSpan.text,
            fuzzy,
          );
          lineMatchedAny = true;
          continue;
        }
      }

      rawUnmatchedList.push({
        text: qSpan.text,
        hadBullet: line.hadBullet,
        isQuoted: true,
      });
    }

    // 4. 非引用チャンクの処理（2段階リスト分割＋アーティストペア＋最長一致辞書スキャン）
    const processAtomicItem = (
      item: TextSpan,
      isFromList: boolean,
    ): boolean => {
      const itemNorm = normalizeForSearch(item.text);
      if (!itemNorm || index.knownArtistSet.has(itemNorm)) {
        return false;
      }

      // 明示的アーティスト＋曲名ペア（例: 「Wing / KOTOKO」「川田まみ / SEED」）
      const itemPaired = tryArtistPairedMatch(
        item.text,
        index,
        localArtists,
        globalArtists,
      );
      if (itemPaired) {
        pushOccurrence(
          lineBaseOrder + item.start,
          line.lineIndex,
          itemPaired.matchedText,
          itemPaired.candidates,
        );
        return true;
      }

      // リスト要素としての完全一致（非短タイトルのみ）
      if (isFromList) {
        const itemExact = lookupExact(item.text, index, false);
        if (itemExact.length > 0) {
          const scored = scoreEntries(
            itemExact,
            item.text,
            index,
            localArtists,
            globalArtists,
            false,
          );
          pushOccurrence(
            lineBaseOrder + item.start,
            line.lineIndex,
            item.text,
            scored,
          );
          return true;
        }
      }

      // 長文からの Trie ベース最長一致辞書スキャン（短タイトルは Trie 非登録のため安全）
      const scan = scanDictionarySpans(item.text, index.trie);
      let matched = false;
      if (scan.spans.length > 0) {
        for (const span of scan.spans) {
          const scored = scoreEntries(
            span.entries,
            span.matchedText,
            index,
            localArtists,
            globalArtists,
            true,
          );
          pushOccurrence(
            lineBaseOrder + item.start + span.origStart,
            line.lineIndex,
            span.matchedText,
            scored,
          );
        }
        matched = true;
      }

      // 長文内の「KOTOKOのWing」「川田まみのSEED」のような明示的助詞ペアも検出
      const inlineShorts = scanInlineArtistPossessiveShorts(
        scan.unconsumedText || item.text,
        index,
        localArtists,
        globalArtists,
      );
      if (inlineShorts.length > 0) {
        for (const hit of inlineShorts) {
          pushOccurrence(
            lineBaseOrder + item.start + hit.offset,
            line.lineIndex,
            hit.matchedText,
            hit.candidates,
          );
        }
        matched = true;
      }

      if (matched) {
        return true;
      }

      // リスト要素が完全一致・辞書スキャンで拾えなければファジー検索を試す
      if (isFromList && fuzzyProbeCount < MAX_FUZZY_PROBES) {
        fuzzyProbeCount += 1;
        const fuzzy = lookupFuzzy(
          item.text,
          index,
          localArtists,
          globalArtists,
        );
        if (fuzzy.length > 0) {
          pushOccurrence(
            lineBaseOrder + item.start,
            line.lineIndex,
            item.text,
            fuzzy,
          );
          return true;
        }
      }

      return false;
    };

    for (const uSpan of line.unquotedSpans) {
      // まず読点・カンマ・パイプ（、 , |）で粗く分割し、「Wing / KOTOKO」のようなペアを保持
      const primarySplit = splitPrimaryDelimitedSpan(uSpan);
      const coarseItems = primarySplit.items;

      for (const coarseItem of coarseItems) {
        // 粗い単位でアーティストペアが成立するなら `/` で壊さずそのまま確定
        const coarsePaired = tryArtistPairedMatch(
          coarseItem.text,
          index,
          localArtists,
          globalArtists,
        );
        if (coarsePaired) {
          pushOccurrence(
            lineBaseOrder + coarseItem.start,
            line.lineIndex,
            coarsePaired.matchedText,
            coarsePaired.candidates,
          );
          lineMatchedAny = true;
          continue;
        }

        // `/`・`・` 等でさらにリスト分割できる場合
        const fineSplit = splitDelimitedSpan(coarseItem);
        if (fineSplit.isDelimited) {
          let anyFineMatched = false;
          const fineUnmatched: TextSpan[] = [];

          for (const fineItem of fineSplit.items) {
            const matched = processAtomicItem(fineItem, true);
            if (matched) {
              anyFineMatched = true;
              lineMatchedAny = true;
            } else {
              fineUnmatched.push(fineItem);
            }
          }

          // 明示的な `/` 区切りリスト（例: Re-sublimity / 未知のトラック名 / 緋色の空）の未一致要素を保持
          if (anyFineMatched && /[/／|]/.test(coarseItem.text)) {
            for (const uItem of fineUnmatched) {
              rawUnmatchedList.push({
                text: uItem.text,
                hadBullet: true,
                isQuoted: false,
              });
            }
          }
        } else {
          const matched = processAtomicItem(
            coarseItem,
            primarySplit.isDelimited,
          );
          if (matched) {
            lineMatchedAny = true;
          }
        }
      }
    }

    // 5. 行全体でまだ1件もマッチしていない場合はファジー検索 → 未特定候補へ
    if (!lineMatchedAny && line.quotedSpans.length === 0) {
      if (fuzzyProbeCount < MAX_FUZZY_PROBES) {
        fuzzyProbeCount += 1;
        const fuzzy = lookupFuzzy(
          line.cleanedLine,
          index,
          localArtists,
          globalArtists,
        );
        if (fuzzy.length > 0) {
          pushOccurrence(lineBaseOrder, line.lineIndex, line.cleanedLine, fuzzy);
          continue;
        }
      }

      rawUnmatchedList.push({
        text: line.cleanedLine,
        hadBullet: line.hadBullet,
        isQuoted: false,
      });
    }
  }

  // 同一行ですでに直接曲名マッチしているタイアップ作品の「括弧併記タイアップのみ一致」を抑止する
  const coveredTieUpsByLine = new Map<number, Set<string>>();
  for (const occ of occurrences) {
    if (occ.isTieUpOnly) {
      continue;
    }
    let set = coveredTieUpsByLine.get(occ.lineIndex);
    if (!set) {
      set = new Set<string>();
      coveredTieUpsByLine.set(occ.lineIndex, set);
    }
    for (const cand of occ.candidates) {
      if (cand.track.tieUp?.title) {
        set.add(normalizeForSearch(cand.track.tieUp.title));
      }
    }
  }

  const filteredOccurrences = occurrences.filter((occ) => {
    if (!occ.isTieUpOnly || !occ.tieUpTitleNorm) {
      return true;
    }
    const covered = coveredTieUpsByLine.get(occ.lineIndex);
    return !covered || !covered.has(occ.tieUpTitleNorm);
  });

  // 出現順にソートしてから原曲優先・バージョン集約・重複排除を実行
  filteredOccurrences.sort((a, b) => a.order - b.order);

  interface MatchAccumulator {
    order: number;
    track: TrackRecord;
    matchedText: string;
    confidence: number;
    rankScore: number;
    matchReason: MatchReason;
    alternativeMap: Map<string, TrackRecord>;
  }

  const resultsByTrackId = new Map<string, MatchAccumulator>();

  for (const occ of filteredOccurrences) {
    const sortedCandidates = [...occ.candidates].sort((a, b) => {
      if (b.rankScore !== a.rankScore) {
        return b.rankScore - a.rankScore;
      }
      if (
        (a.track.versionType === 'original') !==
        (b.track.versionType === 'original')
      ) {
        return a.track.versionType === 'original' ? -1 : 1;
      }
      return a.track.id.localeCompare(b.track.id);
    });

    let primary = sortedCandidates[0]!;
    const extraAlts: TrackRecord[] = sortedCandidates
      .slice(1)
      .map((c) => c.track);

    // 非原曲（リミックス等）が明示指定なしに最上位になった場合、親となる原曲を主表示へ昇格させる
    if (
      primary.track.versionType !== 'original' &&
      !primary.explicitVariantMatch &&
      primary.track.parentId
    ) {
      const parentTrack = index.trackById.get(primary.track.parentId);
      if (parentTrack) {
        extraAlts.unshift(primary.track);
        primary = {
          ...primary,
          track: parentTrack,
        };
      }
    }

    const childVariants = index.childrenByParentId.get(primary.track.id) ?? [];
    const parentAlt =
      primary.track.parentId !== null
        ? index.trackById.get(primary.track.parentId)
        : undefined;

    const existing = resultsByTrackId.get(primary.track.id);
    const roundedConfidence = Math.min(
      1,
      Math.round(primary.baseConfidence * 1000) / 1000,
    );

    if (!existing) {
      const alternativeMap = new Map<string, TrackRecord>();
      for (const alt of [
        ...extraAlts,
        ...childVariants,
        ...(parentAlt ? [parentAlt] : []),
      ]) {
        if (alt.id !== primary.track.id && !alternativeMap.has(alt.id)) {
          alternativeMap.set(alt.id, alt);
        }
      }

      resultsByTrackId.set(primary.track.id, {
        order: occ.order,
        track: primary.track,
        matchedText: occ.matchedText,
        confidence: roundedConfidence,
        rankScore: primary.rankScore,
        matchReason: primary.matchReason,
        alternativeMap,
      });
    } else {
      if (primary.rankScore > existing.rankScore) {
        existing.matchedText = occ.matchedText;
        existing.confidence = roundedConfidence;
        existing.rankScore = primary.rankScore;
        existing.matchReason = primary.matchReason;
      }
      for (const alt of [...extraAlts, ...childVariants]) {
        if (alt.id !== existing.track.id && !existing.alternativeMap.has(alt.id)) {
          existing.alternativeMap.set(alt.id, alt);
        }
      }
    }
  }

  const matches: MatchedTrack[] = Array.from(resultsByTrackId.values())
    .sort((a, b) => a.order - b.order)
    .map((acc) => ({
      track: acc.track,
      matchedText: acc.matchedText,
      confidence: acc.confidence,
      matchReason: acc.matchReason,
      alternatives: Array.from(acc.alternativeMap.values()),
    }));

  // 入力全体から単一の確定歌手名を判定する（複数歌手が混在する場合は null）
  const resolvedArtist = resolveUnambiguousArtist(globalArtists, matches, index);

  // 未特定候補のフィルタリングと重複排除
  const seenUnmatchedKeys = new Set<string>();
  const unmatched: UnmatchedFragment[] = [];

  for (const raw of rawUnmatchedList) {
    if (unmatched.length >= MAX_UNMATCHED_ITEMS) {
      break;
    }
    if (!isPlausibleUnmatchedFragment(raw, index)) {
      continue;
    }
    const dedupeKey = normalizeForSearch(raw.text);
    if (seenUnmatchedKeys.has(dedupeKey)) {
      continue;
    }
    seenUnmatchedKeys.add(dedupeKey);

    const fragment: UnmatchedFragment = {
      text: raw.text,
      youtubeSearchUrl: buildFallbackSearchLinks(
        raw.text,
        resolvedArtist ?? undefined,
      ).youtube,
    };
    if (resolvedArtist) {
      fragment.inferredArtist = resolvedArtist;
    }
    unmatched.push(fragment);
  }

  return {
    matches,
    unmatched,
    resolvedArtist,
    elapsedMs: performance.now() - startMs,
  };
}
