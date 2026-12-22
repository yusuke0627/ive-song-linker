/**
 * 雑コピペ入力のマルチソング抽出・セグメンテーション＆辞書ベース最長一致スキャナ
 *
 * 1. 行分割＋ツイートノイズ除去＋引用符（「」『』""【】）と非引用チャンクの分離
 * 2. リスト区切り記号（、 / ／ ・ |）による候補分割
 * 3. Trie ベースの事前インデックス済み最長一致辞書スキャン（消費済みスパンをマスクし
 *    重複・包含によるゴースト一致を完全に防止する）
 */

import { normalizeForSearch, stripLineNoise } from './normalize';

/** 辞書エントリの種別 */
export type DictionaryEntryKind =
  | 'title'
  | 'kana'
  | 'romaji'
  | 'alias'
  | 'subtitlePrefix'
  | 'tieUp';

/** 事前インデックスされる1辞書エントリ */
export interface DictionaryEntry {
  /** 検索用正規化キー（NFKC＋小文字＋波ダッシュ／ハイフン統一＋ひらがな統一） */
  key: string;
  /** 登録元の生文字列 */
  rawTerm: string;
  /** 紐づく楽曲 ID */
  trackId: string;
  /** エントリ種別 */
  kind: DictionaryEntryKind;
  /** 短タイトル誤爆ガード対象かどうか */
  isShort: boolean;
  /** 同長スパン衝突時の優先度（大きいほど優先） */
  priority: number;
}

/** 文字単位 Trie ノード */
interface TrieNode {
  children: Map<string, TrieNode>;
  entries: DictionaryEntry[] | null;
}

/** 長文スキャン用の事前構築済み辞書 Trie */
export interface DictionaryTrie {
  root: TrieNode;
}

/** 辞書スキャンで検出された1スパン */
export interface DictionarySpanMatch {
  /** 元テキスト内の開始位置（文字インデックス） */
  origStart: number;
  /** 元テキスト内の終了位置（排他インデックス） */
  origEnd: number;
  /** 元テキストから切り出した一致部分文字列 */
  matchedText: string;
  /** 一致した正規化キー */
  matchedKey: string;
  /** そのキーに紐づく全辞書エントリ */
  entries: DictionaryEntry[];
}

/** テキストの一部区間（元テキスト内オフセット付き） */
export interface TextSpan {
  text: string;
  start: number;
  end: number;
}

/** 行単位のセグメンテーション結果 */
export interface SegmentedLine {
  lineIndex: number;
  rawLine: string;
  cleanedLine: string;
  hadBullet: boolean;
  quotedSpans: TextSpan[];
  unquotedSpans: TextSpan[];
}

/** 水平方向の連続空白 */
const LINE_SPACE_PATTERN = /[ \t\u3000]+/g;

/** 引用符スパン抽出パターン（「...」「『...』」「"..."」「“...”」「【...】」） */
const QUOTED_SPAN_PATTERN =
  /「([^」\n]{1,100})」|『([^』\n]{1,100})』|"([^"\n]{1,100})"|“([^”\n]{1,100})”|【([^】\n]{1,100})】/g;

/** 第1段階の粗い区切り（読点・カンマ・パイプ。曲名/アーティスト表記の `/` を壊さない） */
const PRIMARY_LIST_DELIMITER_PATTERN = /[、,|]/;

/** 第2段階の細かなリスト区切り（スラッシュ・中黒を含む） */
const SECONDARY_LIST_DELIMITER_PATTERN = /[、,／/|・]/;

/** 半角カタカナの結合濁点・半濁点 */
function isHalfwidthVoiceMark(code: number): boolean {
  return code === 0xff9e || code === 0xff9f;
}

/** ASCII 英数字かどうか（単語境界判定用） */
function isAsciiWordChar(ch: string | undefined): boolean {
  if (!ch) {
    return false;
  }
  const code = ch.charCodeAt(0);
  return (
    (code >= 0x61 && code <= 0x7a) || // a-z
    (code >= 0x30 && code <= 0x39) // 0-9
  );
}

/**
 * 辞書エントリ一覧から非短タイトル用の文字 Trie を構築する。
 */
export function buildDictionaryTrie(
  entries: readonly DictionaryEntry[],
): DictionaryTrie {
  const root: TrieNode = { children: new Map(), entries: null };

  for (const entry of entries) {
    if (!entry.key || entry.isShort) {
      continue;
    }

    let node = root;
    for (let i = 0; i < entry.key.length; i++) {
      const ch = entry.key[i]!;
      let next = node.children.get(ch);
      if (!next) {
        next = { children: new Map(), entries: null };
        node.children.set(ch, next);
      }
      node = next;
    }

    if (!node.entries) {
      node.entries = [entry];
    } else {
      node.entries.push(entry);
    }
  }

  return { root };
}

/**
 * 元テキストを検索用正規化文字列へ変換しつつ、正規化後の各文字位置が
 * 元テキストのどの範囲 [origStart, origEnd) に対応するかを記録する。
 */
function buildNormalizedMapping(originalText: string): {
  normText: string;
  origStarts: number[];
  origEnds: number[];
} {
  let normText = '';
  const origStarts: number[] = [];
  const origEnds: number[] = [];

  let i = 0;
  let lastWasSpace = false;

  while (i < originalText.length) {
    const unitStart = i;
    let unitEnd = i + 1;

    // サロゲートペアを1単位としてまとめる
    const code = originalText.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && unitEnd < originalText.length) {
      unitEnd += 1;
    }

    // 半角カタカナ＋直後の半角濁点／半濁点（例: ﾌﾞ -> ぶ）を1単位としてまとめる
    if (
      unitEnd < originalText.length &&
      isHalfwidthVoiceMark(originalText.charCodeAt(unitEnd))
    ) {
      unitEnd += 1;
    }

    const rawUnit = originalText.slice(unitStart, unitEnd);

    // 空白類は単一スペースに圧縮して対応付ける
    if (/^[\s\u3000]+$/.test(rawUnit)) {
      if (normText.length > 0 && !lastWasSpace) {
        normText += ' ';
        origStarts.push(unitStart);
        origEnds.push(unitEnd);
        lastWasSpace = true;
      } else if (lastWasSpace && origEnds.length > 0) {
        origEnds[origEnds.length - 1] = unitEnd;
      }
      i = unitEnd;
      continue;
    }

    lastWasSpace = false;
    const piece = normalizeForSearch(rawUnit);
    for (let k = 0; k < piece.length; k++) {
      normText += piece[k]!;
      origStarts.push(unitStart);
      origEnds.push(unitEnd);
    }

    i = unitEnd;
  }

  // 末尾スペースを除去
  if (normText.endsWith(' ')) {
    normText = normText.slice(0, -1);
    origStarts.pop();
    origEnds.pop();
  }

  return { normText, origStarts, origEnds };
}

/**
 * 長文チャンクに対して Trie ベースの最長一致辞書スキャンを実行する。
 * 一致したスパンは占有済みとして消費し、重なり合う部分文字列によるゴースト一致を防ぐ。
 */
export function scanDictionarySpans(
  originalText: string,
  trie: DictionaryTrie,
): { spans: DictionarySpanMatch[]; unconsumedText: string } {
  if (!originalText.trim()) {
    return { spans: [], unconsumedText: '' };
  }

  const { normText, origStarts, origEnds } = buildNormalizedMapping(originalText);
  if (!normText) {
    return { spans: [], unconsumedText: '' };
  }

  interface CandidateSpan {
    normStart: number;
    normEnd: number;
    length: number;
    maxPriority: number;
    entries: DictionaryEntry[];
  }

  const candidates: CandidateSpan[] = [];
  const root = trie.root;

  // O(L * maxTermDepth) の単一パスで全候補スパンを収集
  for (let start = 0; start < normText.length; start++) {
    const firstChar = normText[start]!;
    let node = root.children.get(firstChar);
    if (!node) {
      continue;
    }

    // ASCII 単語の途中からの開始は拒否
    if (isAsciiWordChar(firstChar) && isAsciiWordChar(normText[start - 1])) {
      continue;
    }

    let pos = start;
    while (node) {
      const end = pos + 1;
      if (node.entries && node.entries.length > 0) {
        const lastChar = normText[end - 1]!;
        const boundaryOk =
          !isAsciiWordChar(lastChar) || !isAsciiWordChar(normText[end]);

        if (boundaryOk) {
          let maxPriority = 0;
          for (const entry of node.entries) {
            if (entry.priority > maxPriority) {
              maxPriority = entry.priority;
            }
          }
          candidates.push({
            normStart: start,
            normEnd: end,
            length: end - start,
            maxPriority,
            entries: node.entries,
          });
        }
      }

      pos += 1;
      if (pos >= normText.length) {
        break;
      }
      node = node.children.get(normText[pos]!);
    }
  }

  if (candidates.length === 0) {
    return { spans: [], unconsumedText: originalText };
  }

  // 最長スパン優先 → 優先度降順 → 出現位置昇順で貪欲に非重複採用
  candidates.sort((a, b) => {
    if (b.length !== a.length) {
      return b.length - a.length;
    }
    if (b.maxPriority !== a.maxPriority) {
      return b.maxPriority - a.maxPriority;
    }
    return a.normStart - b.normStart;
  });

  const occupied = new Uint8Array(normText.length);
  const accepted: DictionarySpanMatch[] = [];

  for (const cand of candidates) {
    let overlaps = false;
    for (let idx = cand.normStart; idx < cand.normEnd; idx++) {
      if (occupied[idx] === 1) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) {
      continue;
    }

    for (let idx = cand.normStart; idx < cand.normEnd; idx++) {
      occupied[idx] = 1;
    }

    const origStart = origStarts[cand.normStart]!;
    const origEnd = origEnds[cand.normEnd - 1]!;
    accepted.push({
      origStart,
      origEnd,
      matchedText: originalText.slice(origStart, origEnd).trim(),
      matchedKey: normText.slice(cand.normStart, cand.normEnd),
      entries: cand.entries,
    });
  }

  // 元の文章内での出現順に並べ直す
  accepted.sort((a, b) => a.origStart - b.origStart);

  // 未消費テキストを構築
  let unconsumed = '';
  let cursor = 0;
  for (const span of accepted) {
    if (span.origStart > cursor) {
      unconsumed += `${originalText.slice(cursor, span.origStart)} `;
    }
    cursor = Math.max(cursor, span.origEnd);
  }
  if (cursor < originalText.length) {
    unconsumed += originalText.slice(cursor);
  }

  return {
    spans: accepted,
    unconsumedText: unconsumed.replace(LINE_SPACE_PATTERN, ' ').trim(),
  };
}

/**
 * 1行の文字列を引用符スパンと非引用スパンへ分割する。
 */
function extractQuotedAndUnquotedSpans(line: string): {
  quotedSpans: TextSpan[];
  unquotedSpans: TextSpan[];
} {
  const quotedSpans: TextSpan[] = [];
  const unquotedSpans: TextSpan[] = [];

  QUOTED_SPAN_PATTERN.lastIndex = 0;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = QUOTED_SPAN_PATTERN.exec(line)) !== null) {
    const fullStart = match.index;
    const fullEnd = fullStart + match[0].length;
    const inner = (
      match[1] ??
      match[2] ??
      match[3] ??
      match[4] ??
      match[5] ??
      ''
    ).trim();

    if (fullStart > lastIndex) {
      const before = line.slice(lastIndex, fullStart).trim();
      if (before) {
        unquotedSpans.push({
          text: before,
          start: lastIndex,
          end: fullStart,
        });
      }
    }

    if (inner) {
      quotedSpans.push({
        text: inner,
        start: fullStart,
        end: fullEnd,
      });
    }

    lastIndex = fullEnd;
  }

  if (lastIndex < line.length) {
    const tail = line.slice(lastIndex).trim();
    if (tail) {
      unquotedSpans.push({
        text: tail,
        start: lastIndex,
        end: line.length,
      });
    }
  }

  return { quotedSpans, unquotedSpans };
}

/**
 * 指定された区切り正規表現で TextSpan をオフセット付きサブスパンへ分割する。
 */
function splitSpanByRegex(
  span: TextSpan,
  delimiterRegex: RegExp,
): { isDelimited: boolean; items: TextSpan[] } {
  const items: TextSpan[] = [];
  const globalSplitter = new RegExp(`${delimiterRegex.source}+`, 'g');
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = globalSplitter.exec(span.text)) !== null) {
    const part = span.text.slice(cursor, match.index).trim();
    if (part) {
      items.push({
        text: part,
        start: span.start + cursor,
        end: span.start + match.index,
      });
    }
    cursor = match.index + match[0].length;
  }

  if (cursor < span.text.length) {
    const tail = span.text.slice(cursor).trim();
    if (tail) {
      items.push({
        text: tail,
        start: span.start + cursor,
        end: span.end,
      });
    }
  }

  return {
    isDelimited: items.length >= 2,
    items: items.length > 0 ? items : [span],
  };
}

/**
 * 読点・カンマ・パイプ（、 , |）で粗く分割する（「Wing / KOTOKO、SEED / 川田まみ」のペアを保持するため）。
 */
export function splitPrimaryDelimitedSpan(span: TextSpan): {
  isDelimited: boolean;
  items: TextSpan[];
} {
  if (!PRIMARY_LIST_DELIMITER_PATTERN.test(span.text)) {
    return { isDelimited: false, items: [span] };
  }
  return splitSpanByRegex(span, PRIMARY_LIST_DELIMITER_PATTERN);
}

/**
 * スラッシュ・中黒を含む全リスト区切り（、 , ／ / | ・）で分割する。
 */
export function splitDelimitedSpan(span: TextSpan): {
  isDelimited: boolean;
  items: TextSpan[];
} {
  if (!SECONDARY_LIST_DELIMITER_PATTERN.test(span.text)) {
    return { isDelimited: false, items: [span] };
  }
  return splitSpanByRegex(span, SECONDARY_LIST_DELIMITER_PATTERN);
}

/**
 * 生入力を行単位に分解し、ツイートノイズ除去・箇条書き判定・引用符分離を行う。
 */
export function segmentLines(rawInput: string): SegmentedLine[] {
  if (!rawInput) {
    return [];
  }

  const rawLines = rawInput.replace(/\r\n?/g, '\n').split('\n');
  const result: SegmentedLine[] = [];

  for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex++) {
    const rawLine = rawLines[lineIndex]!;
    const { cleanedLine, hadBullet } = stripLineNoise(rawLine);

    if (!cleanedLine) {
      continue;
    }

    const { quotedSpans, unquotedSpans } =
      extractQuotedAndUnquotedSpans(cleanedLine);

    result.push({
      lineIndex,
      rawLine,
      cleanedLine,
      hadBullet,
      quotedSpans,
      unquotedSpans,
    });
  }

  return result;
}
