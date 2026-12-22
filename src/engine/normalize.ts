/**
 * テキスト正規化・ノイズ除去ユーティリティ（ブラウザ純粋 TypeScript）
 *
 * 雑コピペ入力（全角・半角、大文字・小文字、波ダッシュ、ハイフン、
 * ひらがな・カタカナ、X の URL・メンション・ハッシュタグ・箇条書き記号等）を
 * 決定論的かつ高速に正規化する。
 */

/** 波ダッシュ・全角チルダ等を半角チルダへ統一する正規表現 */
const WAVE_DASH_PATTERN = /[\u301C\uFF5E\u223C\u2053]/g;

/** 各種ハイフン・ダッシュ・マイナス記号を半角ハイフンへ統一する正規表現（長音記号「ー」U+30FCは除外） */
const HYPHEN_PATTERN = /[\u2010-\u2015\u2212\uFF0D]/g;

/** 各種アポストロフィを半角アポストロフィへ統一する正規表現 */
const APOSTROPHE_PATTERN = /[\u2018\u2019\uFF07]/g;

/** 各種ダブルクォートを半角ダブルクォートへ統一する正規表現 */
const DOUBLE_QUOTE_PATTERN = /[\u201C\u201D\uFF02]/g;

/** URL 検出パターン */
const URL_PATTERN = /(?:https?:\/\/|www\.)[^\s\u3000]+/gi;

/** X (Twitter) メンション検出パターン */
const MENTION_PATTERN = /(^|[\s\u3000])@[A-Za-z0-9_]{1,30}\b/g;

/** X (Twitter) ハッシュタグ検出パターン */
const HASHTAG_PATTERN = /(^|[\s\u3000])#[^\s\u3000#「」『』()（）【】]+/gu;

/** 絵文字（Extended_Pictographic）および異体字セレクタ・ZWJ 除去パターン */
const EMOJI_PATTERN =
  /(?:\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?)*)/gu;

/** 行頭の箇条書き・番号・音符記号パターン */
const LEADING_BULLET_PATTERN =
  /^(?:[・･•●○◎◇◆■□▲△▼▽▶▷▸►★☆♪♫♬♩※*+]+|[-–—−](?=\s|[^\d])|(?:\d{1,3}|[０-９]{1,3})\s*[.)．。）\]:：]|[①-⑳㉑-㉟㊱-㊿]|[(（]\s*(?:\d{1,3}|[０-９]{1,3})\s*[)）])\s*/u;

/** 行末・孤立した装飾音符記号パターン */
const DECORATIVE_NOTE_PATTERN = /(?:^|[\s\u3000])[♪♫♬♩]+(?=[\s\u3000]|$)/gu;

/** 水平方向の連続空白 */
const HORIZONTAL_SPACE_PATTERN = /[ \t\u3000]+/g;

/**
 * 文字列を NFKC 正規化・小文字化・波ダッシュ／ハイフン統一・空白正規化する。
 * 日本語の長音記号「ー」（U+30FC）は破壊せずそのまま保持する。
 */
export function normalizeText(input: string): string {
  if (!input) {
    return '';
  }

  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(WAVE_DASH_PATTERN, '~')
    .replace(HYPHEN_PATTERN, '-')
    .replace(APOSTROPHE_PATTERN, "'")
    .replace(DOUBLE_QUOTE_PATTERN, '"')
    .replace(/[\s\u3000]+/g, ' ')
    .trim();
}

/**
 * カタカナ（半角カタカナ＋濁点・半濁点も含む）をひらがなへ統一する。
 * 長音記号「ー」、漢字、英数字、記号はそのまま保持する。
 */
export function toHiragana(input: string): string {
  if (!input) {
    return '';
  }

  const nfkc = input.normalize('NFKC');
  let result = '';
  for (let i = 0; i < nfkc.length; i++) {
    const code = nfkc.charCodeAt(i);
    // ァ (0x30A1) 〜 ヶ (0x30F6) をひらがな (0x3041 〜 0x3096) へシフト
    if (code >= 0x30a1 && code <= 0x30f6) {
      result += String.fromCharCode(code - 0x60);
    } else {
      result += nfkc[i];
    }
  }
  return result;
}

/**
 * 検索照合用の統一キー（NFKC＋小文字＋波ダッシュ／ハイフン統一＋ひらがな統一）を生成する。
 */
export function normalizeForSearch(input: string): string {
  return toHiragana(normalizeText(input));
}

/**
 * 1行の先頭にある箇条書き・番号・音符マーカーを繰り返し除去し、マーカーの有無も返す。
 */
export function stripLeadingBullet(line: string): {
  text: string;
  hadBullet: boolean;
} {
  let current = line.trim();
  let hadBullet = false;

  // 「・♪ 曲名」のような複合マーカーにも対応するためループで剥がす
  for (let guard = 0; guard < 4; guard++) {
    const next = current.replace(LEADING_BULLET_PATTERN, '').trim();
    if (next === current) {
      break;
    }
    hadBullet = true;
    current = next;
  }

  return { text: current, hadBullet };
}

/**
 * 1行分から URL・@メンション・#ハッシュタグ・絵文字・行頭箇条書き記号を除去する。
 */
export function stripLineNoise(rawLine: string): {
  cleanedLine: string;
  hadBullet: boolean;
} {
  const withoutNoise = rawLine
    .replace(URL_PATTERN, ' ')
    .replace(MENTION_PATTERN, '$1')
    .replace(HASHTAG_PATTERN, '$1')
    .replace(EMOJI_PATTERN, ' ')
    .replace(DECORATIVE_NOTE_PATTERN, ' ')
    .replace(HORIZONTAL_SPACE_PATTERN, ' ')
    .trim();

  if (!withoutNoise) {
    return { cleanedLine: '', hadBullet: false };
  }

  const stripped = stripLeadingBullet(withoutNoise);
  const cleanedLine = stripped.text
    .replace(DECORATIVE_NOTE_PATTERN, ' ')
    .replace(HORIZONTAL_SPACE_PATTERN, ' ')
    .trim();

  return { cleanedLine, hadBullet: stripped.hadBullet };
}

/**
 * X (Twitter) 投稿やコピペ文字列から URL・@メンション・#ハッシュタグ・絵文字・
 * 行頭箇条書き記号などのノイズを除去する。改行構造は保持し、空行は取り除く。
 */
export function stripTweetNoise(input: string): string {
  if (!input) {
    return '';
  }

  const unifiedLines = input.replace(/\r\n?/g, '\n').split('\n');
  const cleanedLines: string[] = [];

  for (const rawLine of unifiedLines) {
    const { cleanedLine } = stripLineNoise(rawLine);
    if (cleanedLine) {
      cleanedLines.push(cleanedLine);
    }
  }

  return cleanedLines.join('\n');
}

/**
 * 正規化後の文字列から空白・ハイフン・中黒・チルダを除いたコンパクトキーを作る。
 * ローマ字や英題のスペース有無のゆれ吸収に利用する。
 */
export function toCompactSearchKey(input: string): string {
  return normalizeForSearch(input).replace(/[\s\-~・'"]/g, '');
}
