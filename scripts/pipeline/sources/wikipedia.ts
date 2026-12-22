import type { AlbumInfo, TieUpCategory, TieUpInfo } from '../../../src/types/track';
import { FileCache, PIPELINE_USER_AGENT, RateLimiter, fetchJsonWithCache } from '../cache';
import type { FetchLike, RawTrackCandidate } from '../types';
import {
  findIveVocalistProfile,
  shouldIncludeRawTrack,
} from './musicbrainz';
import { JA_WIKIPEDIA_API_BASE } from './metadata';

/** I've 関連クリエイター名（IKU 等の一部外部提供曲を持つ歌手の I've 制作判定に利用） */
const IVE_CREATOR_NAMES = new Set([
  '高瀬一矢',
  '中沢伴行',
  '井内舞子',
  '羽越実有',
  'c.g mix',
  '尾崎武士',
  '中坪淳彦',
  'fish tone',
  '渡部真也',
  'wata',
  'nami',
  '舞崎なみ',
  '一色由比',
  'sora',
]);

/** Wikipedia アルバムページ収集対象定義 */
export interface WikipediaAlbumPageSpec {
  /** 日本語 Wikipedia ページタイトル */
  pageTitle: string;
  /** 表示用アルバム名（省略時はページタイトルから曖昧さ回避括弧を除いた名称） */
  albumTitle?: string;
  /** アルバム既定アーティスト（コンピレーションの場合は null） */
  defaultArtist: string | null;
  /** I've 制作確定フラグ（KOTOKO 卒業後含むアルバムは undefined） */
  isIveProduced?: boolean;
}

/** Wikipedia アーティストページ収集対象定義 */
export interface WikipediaArtistPageSpec {
  /** 日本語 Wikipedia ページタイトル */
  pageTitle: string;
  /** 正規アーティスト名 */
  artist: string;
  /** I've 制作確定フラグ */
  isIveProduced?: boolean;
  /** 指定セクションのみを収集する場合の見出しキーワード（例: IKU の I've関連） */
  onlySectionPattern?: RegExp;
  /** シングル一覧表からも曲名を収集するか */
  includeSingles?: boolean;
}

/** 収集対象の I've コンピレーション＆歌姫アルバム一覧（日本語 Wikipedia CC-BY-SA） */
export const WIKIPEDIA_ALBUM_PAGES: readonly WikipediaAlbumPageSpec[] = [
  // --- I've GIRLS COMPILATION シリーズ ---
  { pageTitle: 'Regret (アルバム)', albumTitle: 'regret', defaultArtist: null, isIveProduced: true },
  { pageTitle: 'verge (アルバム)', albumTitle: 'verge', defaultArtist: null, isIveProduced: true },
  { pageTitle: 'disintegration', albumTitle: 'Disintegration', defaultArtist: null, isIveProduced: true },
  { pageTitle: 'LAMENT', albumTitle: 'LAMENT', defaultArtist: null, isIveProduced: true },
  { pageTitle: 'OUT FLOW', albumTitle: 'OUT FLOW', defaultArtist: null, isIveProduced: true },
  { pageTitle: 'COLLECTIVE', albumTitle: 'COLLECTIVE', defaultArtist: null, isIveProduced: true },
  { pageTitle: 'EXTRACT', albumTitle: 'EXTRACT', defaultArtist: null, isIveProduced: true },
  { pageTitle: 'LEVEL OCTAVE', albumTitle: 'LEVEL OCTAVE', defaultArtist: null, isIveProduced: true },
  { pageTitle: 'Evidence nine', albumTitle: 'Evidence nine', defaultArtist: null, isIveProduced: true },
  { pageTitle: 'The Time 〜12 Colors〜', albumTitle: 'The Time 〜12 Colors〜', defaultArtist: null, isIveProduced: true },
  { pageTitle: "ALIVE (I'veのアルバム)", albumTitle: 'ALIVE', defaultArtist: null, isIveProduced: true },
  // --- SHORT CIRCUIT / MANIA Tracks / I've コンピレーション ---
  { pageTitle: 'SHORT CIRCUIT (アルバム)', albumTitle: 'SHORT CIRCUIT', defaultArtist: null, isIveProduced: true },
  { pageTitle: 'SHORT CIRCUIT II', albumTitle: 'SHORT CIRCUIT II', defaultArtist: null, isIveProduced: true },
  { pageTitle: 'SHORT CIRCUIT III', albumTitle: 'SHORT CIRCUIT III', defaultArtist: null, isIveProduced: true },
  { pageTitle: "I've MANIA Tracks Vol.I", defaultArtist: null, isIveProduced: true },
  { pageTitle: "I've MANIA Tracks Vol.II", defaultArtist: null, isIveProduced: true },
  { pageTitle: "I've MANIA Tracks Vol.III", defaultArtist: null, isIveProduced: true },
  { pageTitle: "I've C-VOX 2000-2014", defaultArtist: null, isIveProduced: true },
  { pageTitle: 'Dear Feeling', defaultArtist: null, isIveProduced: true },
  { pageTitle: 'DiRTY GiFT', defaultArtist: null, isIveProduced: true },
  {
    pageTitle: "I've Sound 10th Anniversary 「Departed to the future」Special CD BOX",
    albumTitle: "I've Sound 10th Anniversary 「Departed to the future」Special CD BOX",
    defaultArtist: null,
    isIveProduced: true,
  },
  {
    pageTitle: "G.C.BEST -I've GIRL's COMPILATION BEST-",
    defaultArtist: null,
    isIveProduced: true,
  },
  // --- KOTOKO フルディスコグラフィ（I've 時代 + I've 卒業後含む） ---
  { pageTitle: '空を飛べたら…', defaultArtist: 'KOTOKO' },
  { pageTitle: '羽-hane-', albumTitle: '羽 -hane-', defaultArtist: 'KOTOKO', isIveProduced: true },
  { pageTitle: '硝子の靡風', defaultArtist: 'KOTOKO', isIveProduced: true },
  { pageTitle: 'UZU-MAKI', defaultArtist: 'KOTOKO', isIveProduced: true },
  { pageTitle: 'イプシロンの方舟', defaultArtist: 'KOTOKO', isIveProduced: true },
  { pageTitle: 'ヒラく宇宙ポケット', defaultArtist: 'KOTOKO' },
  { pageTitle: '空中パズル', defaultArtist: 'KOTOKO' },
  { pageTitle: 'Tears cyclone -廻-', defaultArtist: 'KOTOKO' },
  { pageTitle: 'Tears cyclone -醒-', defaultArtist: 'KOTOKO' },
  { pageTitle: 'すぅぃ〜とさいくろん-☆いぇいっ☆-', defaultArtist: 'KOTOKO' },
  { pageTitle: 'リデコレイト・マイセルフ', defaultArtist: 'KOTOKO' },
  { pageTitle: 'Starry Crystal', defaultArtist: 'KOTOKO' },
  { pageTitle: "KOTOKO's GAME SONG COMPLETE BOX \"The Bible\"", defaultArtist: 'KOTOKO' },
  { pageTitle: 'KOTOKO Anime song\'s complete album "The Fable"', defaultArtist: 'KOTOKO' },
  { pageTitle: "KOTOKO ANIME'S COMPILATION BEST", defaultArtist: 'KOTOKO' },
  // --- 川田まみ ---
  { pageTitle: 'SEED (川田まみのアルバム)', albumTitle: 'SEED', defaultArtist: '川田まみ', isIveProduced: true },
  { pageTitle: 'SAVIA', defaultArtist: '川田まみ', isIveProduced: true },
  { pageTitle: 'LINKAGE', defaultArtist: '川田まみ', isIveProduced: true },
  { pageTitle: 'SQUARE THE CIRCLE', defaultArtist: '川田まみ', isIveProduced: true },
  { pageTitle: 'PARABLEPSIA', defaultArtist: '川田まみ', isIveProduced: true },
  { pageTitle: 'MAMI KAWADA BEST "F"', defaultArtist: '川田まみ', isIveProduced: true },
  // --- MELL ---
  { pageTitle: 'MELLSCOPE', defaultArtist: 'MELL', isIveProduced: true },
  { pageTitle: 'MIRAGE (MELLのアルバム)', albumTitle: 'MIRAGE', defaultArtist: 'MELL', isIveProduced: true },
  { pageTitle: 'Entrust 〜the name of MELL〜', defaultArtist: 'MELL', isIveProduced: true },
  // --- 島みやえい子 ---
  { pageTitle: 'ULYSSES', defaultArtist: '島みやえい子', isIveProduced: true },
  { pageTitle: 'O (島みやえい子のアルバム)', albumTitle: 'O', defaultArtist: '島みやえい子', isIveProduced: true },
  { pageTitle: 'ひかりなでしこ', defaultArtist: '島みやえい子', isIveProduced: true },
  {
    pageTitle: 'Perfect World (島みやえい子のアルバム)',
    albumTitle: 'Perfect World',
    defaultArtist: '島みやえい子',
    isIveProduced: true,
  },
  { pageTitle: 'E.P.S -Eiko PRIMARY SELECTION-', defaultArtist: '島みやえい子', isIveProduced: true },
  // --- 詩月カオリ / Larval Stage Planning / C.G mix / IKU (I've制作作品) ---
  { pageTitle: 'SPYGLASS', defaultArtist: '詩月カオリ', isIveProduced: true },
  { pageTitle: 'LSP (アルバム)', albumTitle: 'LSP', defaultArtist: 'Larval Stage Planning', isIveProduced: true },
  { pageTitle: 'In your life', defaultArtist: 'C.G mix', isIveProduced: true },
  { pageTitle: 'ADVANCE (C.G mixのアルバム)', albumTitle: 'ADVANCE', defaultArtist: 'C.G mix', isIveProduced: true },
  { pageTitle: '音のない夜空に/木の芽風', defaultArtist: 'IKU', isIveProduced: true },
  { pageTitle: 'Rimless〜フチナシノセカイ〜', defaultArtist: 'IKU', isIveProduced: true },
  { pageTitle: '誓い言〜もう一度だけ〜', defaultArtist: 'IKU', isIveProduced: true },
  { pageTitle: 'ユアウエア', defaultArtist: 'IKU', isIveProduced: true },
];

/** 収集対象のアーティストページ一覧（タイアップ一覧・シングル補完用） */
export const WIKIPEDIA_ARTIST_PAGES: readonly WikipediaArtistPageSpec[] = [
  { pageTitle: 'KOTOKO', artist: 'KOTOKO', includeSingles: true },
  { pageTitle: 'Outer (ユニット)', artist: 'KOTOKO', isIveProduced: true, includeSingles: true },
  { pageTitle: '川田まみ', artist: '川田まみ', isIveProduced: true, includeSingles: true },
  { pageTitle: 'MELL', artist: 'MELL', isIveProduced: true, includeSingles: true },
  { pageTitle: '島みやえい子', artist: '島みやえい子', isIveProduced: true, includeSingles: false },
  { pageTitle: '詩月カオリ', artist: '詩月カオリ', isIveProduced: true, includeSingles: true },
  { pageTitle: 'Larval Stage Planning', artist: 'Larval Stage Planning', isIveProduced: true, includeSingles: true },
  { pageTitle: 'C.G mix', artist: 'C.G mix', isIveProduced: true, includeSingles: false },
  { pageTitle: 'RINA (歌手)', artist: 'RINA', isIveProduced: true, includeSingles: true },
  { pageTitle: '柚子乃', artist: '柚子乃', isIveProduced: true, includeSingles: true },
  { pageTitle: '佐藤アスカ', artist: '佐藤アスカ', isIveProduced: true, includeSingles: true },
];

interface MediaWikiRevisionsResponse {
  query?: {
    normalized?: Array<{ from: string; to: string }>;
    redirects?: Array<{ from: string; to: string }>;
    pages?: Record<
      string,
      {
        title?: string;
        missing?: string;
        revisions?: Array<{
          slots?: {
            main?: {
              '*'?: string;
            };
          };
          '*'?: string;
        }>;
      }
    >;
  };
}

/** Wikipedia のマークアップを除去してプレーンテキスト化する */
export function cleanWikiText(raw: string): string {
  let text = raw;

  // HTML コメント・脚注タグを除去
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  text = text.replace(/<ref\b[^>]*\/>/gi, '');
  text = text.replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, '');

  // 一般的なインラインテンプレートを段階的に展開・除去
  for (let i = 0; i < 4; i += 1) {
    text = text.replace(
      /\{\{\s*(?:ref|efn|sfn|cite[^|}]*|note|要出典|リンク切れ|要検証)[^}]*\}\}/gi,
      '',
    );
    text = text.replace(
      /\{\{\s*(?:仮リンク|ill2?)\s*\|\s*([^|{}]+)(?:\|[^{}]*)?\}\}/gi,
      '$1',
    );
    text = text.replace(
      /\{\{\s*(?:Ruby|ルビ)\s*\|\s*([^|{}]+)\s*\|[^{}]*\}\}/gi,
      '$1',
    );
    text = text.replace(
      /\{\{\s*(?:lang\|[^|{}]+|small|big|nowrap|nihongo)\s*\|\s*([^|{}]+)(?:\|[^{}]*)?\}\}/gi,
      '$1',
    );
    text = text.replace(/\{\{[^{}]*\}\}/g, '');
  }

  // 内部リンク [[target|display]] -> display, [[target]] -> target
  text = text.replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, '$1');
  text = text.replace(/\[\[([^\]]+)\]\]/g, '$1');

  // 外部リンク [https://... label] -> label
  text = text.replace(/\[https?:\/\/\S+\s+([^\]]+)\]/g, '$1');
  text = text.replace(/\[https?:\/\/\S+\]/g, '');

  // 太字・斜体・HTML タグ
  text = text.replace(/'''/g, '').replace(/''/g, '');
  text = text.replace(/<br\s*\/?>/gi, ' ');
  text = text.replace(/<[^>]+>/g, '');

  // HTML エンティティ
  text = text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');

  return text.replace(/\s+/g, ' ').trim();
}

/** 曲名として妥当か検証し、末尾の長さ表記（[4:52] 等）や不要な括弧を除去する */
export function sanitizeSongTitle(rawTitle: string): string | null {
  let title = cleanWikiText(rawTitle)
    // 末尾の演奏時間表記 [4:52] / (4:52) を除去
    .replace(/\s*[\[(（]\s*\d{1,2}:\d{2}\s*[\])）]\s*$/, '')
    // 末尾のフィーチャリング括弧注記（例: （Aiobahn feat. KOTOKO））を除去
    .replace(/\s*[（(][^）)]*\bfeat\.?\s+[^）)]*[）)]\s*$/i, '')
    // 末尾の注釈番号 [1], [a], ※1 等を除去
    .replace(/\s*(?:\[[a-z0-9]+\]|※\d*)\s*$/gi, '')
    // 外側の鍵括弧を除去（曲名全体が括弧囲いの場合のみ）
    .replace(/^[「『"](.+)[」』"]$/, '$1')
    .trim();

  // 余分なスペース整形
  title = title.replace(/\s+/g, ' ').trim();

  if (!title || title.length > 120) {
    return null;
  }

  // 表ヘッダ・見出し・注記・非曲名テキストを弾く
  if (
    /^(?:曲名|楽曲|タイトル|収録曲|備考|タイアップ|時期|発売日|規格品番|オリコン|最高位|全作詞|全作曲|特記以外|初回限定盤|通常盤|なし|不明|-|—|–|\?+)$/i.test(
      title,
    ) ||
    /^(?:disc|cd|dvd|bd|blu-ray)\s*\d*/i.test(title) ||
    /^\d{4}年(?:\d{1,2}月)?(?:\d{1,2}日)?$/.test(title) ||
    /^[A-Z]{2,5}-\d{3,6}$/.test(title) ||
    title.startsWith('|') ||
    title.startsWith('!') ||
    title.startsWith('※')
  ) {
    return null;
  }

  return title;
}

/** ページタイトルから曖昧さ回避括弧を除いたアルバム名を返す */
function defaultAlbumTitleFromPage(pageTitle: string): string {
  return pageTitle
    .replace(/\s*\([^)]*(?:アルバム|シングル|I've|川田まみ|MELL|島みやえい子|C\.G mix)[^)]*\)\s*$/, '')
    .trim();
}

/** Infobox 内の発売日から年（YYYY）を抽出する */
export function extractInfoboxReleaseYear(wikitext: string): number | undefined {
  const match = wikitext.match(
    /\|\s*(?:Released|リリース|発売日)\s*=\s*([^\n]+)/i,
  );
  if (!match?.[1]) {
    return undefined;
  }
  const yearMatch = match[1].match(/(199\d|20[0-3]\d)/);
  if (!yearMatch?.[1]) {
    return undefined;
  }
  const year = Number(yearMatch[1]);
  return year >= 1990 && year <= 2100 ? year : undefined;
}

/** ボーカリスト文字列を I've ボーカリスト配列へ正規化分解する */
export function parseArtistNames(rawArtist: string): {
  artists: string[];
  artistRomaji: string[];
} {
  const cleaned = cleanWikiText(rawArtist)
    .replace(/^(?:歌|ボーカル|ヴォーカル|vocal|vocals|feat\.?)[：:\s]+/i, '')
    // ユニット名の後ろのメンバー列挙括弧（例: "Healing Leaf（島みやえい子・川田まみ）"）を除去
    .replace(/\s*[（(][^）)]*[）)]/g, '')
    .trim();

  if (!cleaned) {
    return { artists: [], artistRomaji: [] };
  }

  // 単体または登録済みユニット表記としてそのままマッチするか先に確認
  const wholeProfile = findIveVocalistProfile(cleaned);
  if (
    wholeProfile &&
    !/\s+(?:to|and|&|feat\.?|×|✕)\s+|[・、,]/i.test(cleaned)
  ) {
    return {
      artists: [wholeProfile.canonical],
      artistRomaji: [wholeProfile.romaji],
    };
  }

  // ユニット／コラボ表記（KOTOKO to 詩月カオリ、KOTOKO・AKI・RIMIKKA、柚子乃 and RINA 等）を分割
  const parts = cleaned
    .split(/\s*(?:[・、,×✕]|(?:\s+(?:to|and|&|feat\.?|with)\s+)|(?:\s*&\s*))\s*/i)
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !/^(?:chorus|コーラス)$/i.test(p));

  const artists: string[] = [];
  const artistRomaji: string[] = [];

  for (const part of parts) {
    const profile = findIveVocalistProfile(part);
    const canonical = profile ? profile.canonical : part;
    const romaji = profile ? profile.romaji : part;
    if (!artists.includes(canonical)) {
      artists.push(canonical);
    }
    if (!artistRomaji.includes(romaji)) {
      artistRomaji.push(romaji);
    }
  }

  return { artists, artistRomaji };
}

/** 作曲・編曲者リスト文字列を分解してクリーンな配列にする */
function parseCreatorList(raw: string): string[] {
  const cleaned = cleanWikiText(raw)
    .replace(/\s*[（(][^）)]*[）)]\s*/g, ' ')
    .trim();
  if (!cleaned || /^(?:不明|なし|-|—)$/.test(cleaned)) {
    return [];
  }
  return Array.from(
    new Set(
      cleaned
        .split(/[・、,/／]|(?:\s+and\s+)|(?:\s*&\s*)/i)
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s.length <= 40),
    ),
  );
}

/** クレジット行（例: 作詞：KOTOKO／作曲・編曲：高瀬一矢）から作曲・編曲者を抽出する */
function extractCreditsFromLine(line: string): {
  composers: string[];
  arrangers: string[];
} {
  const cleaned = cleanWikiText(line);
  const composers: string[] = [];
  const arrangers: string[] = [];

  // 「作詞・作曲・編曲：X」「作編曲：X」「作曲・編曲：X」「作曲：X」「編曲：X」を順に抽出
  const pattern =
    /(作詞[・･\s]*作曲[・･\s]*編曲|作詞[・･\s]*作編曲|作曲[・･\s]*編曲|作編曲|作詞[・･\s]*作曲|作曲|編曲)[：:]\s*([^/／、,\n]+(?:[、,][^/／\n:：]+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(cleaned)) !== null) {
    const label = match[1]!;
    const rawNames = match[2]!
      // 次のクレジットラベルが混入している場合は直前で切る
      .replace(/\s*(?:作詞|作曲|編曲|作編曲|歌|ボーカル)[：:].*$/, '')
      .trim();
    const names = parseCreatorList(rawNames);
    if (label.includes('作曲') || label.includes('作編曲')) {
      composers.push(...names);
    }
    if (label.includes('編曲')) {
      arrangers.push(...names);
    }
  }

  return {
    composers: Array.from(new Set(composers)),
    arrangers: Array.from(new Set(arrangers)),
  };
}

/** タイアップ説明文（例: PCゲーム『カラフルキッス』オープニングテーマ）を構造化する */
export function parseTieUpDescription(rawText: string): TieUpInfo | null {
  const text = cleanWikiText(rawText).normalize('NFKC');
  if (!text || /^(?:なし|-|—)$/.test(text)) {
    return null;
  }

  // 『...』または「...」からタイアップ作品名を抽出
  const workMatch = text.match(/[『「]([^』」]{1,100})[』」]/);
  if (!workMatch?.[1]) {
    return null;
  }
  const workTitle = workMatch[1].trim();
  if (!workTitle) {
    return null;
  }

  const prefix = text.slice(0, workMatch.index ?? 0);
  const suffix = text.slice((workMatch.index ?? 0) + workMatch[0].length);

  let category: TieUpCategory = 'other';
  let isR18 = false;

  if (/(?:アダルトゲーム|18禁|美少女ゲーム|エロゲ)/.test(prefix)) {
    category = 'pc-game';
    isR18 = true;
  } else if (/(?:PCゲーム|パソコンゲーム|Windows用?ゲーム|PC用)/i.test(prefix)) {
    category = 'pc-game';
  } else if (/(?:劇場アニメ|アニメ映画|劇場版|映画)/.test(prefix)) {
    category = 'movie';
  } else if (/(?:OVA|OAD)/i.test(prefix)) {
    category = 'ova';
  } else if (/(?:テレビアニメ|TVアニメ|Webアニメ|アニメ)/i.test(prefix)) {
    category = 'anime';
  } else if (
    /(?:家庭用ゲーム|コンシューマ|PS\d|PSP|PS\s*Vita|Switch|Xbox|ドリームキャスト|スマートフォン|スマホ|オンラインゲーム|ブラウザゲーム|アーケード|ゲーム)/i.test(
      prefix,
    )
  ) {
    category = 'game';
  }

  let role: string | undefined;
  const roleSource = `${prefix} ${suffix}`;
  if (/オープニングテーマ|OPテーマ|オープニング|\bOP\b/i.test(roleSource)) {
    role = 'OP';
  } else if (/エンディングテーマ|EDテーマ|エンディング|\bED\b/i.test(roleSource)) {
    role = 'ED';
  } else if (/挿入歌/.test(roleSource)) {
    role = '挿入歌';
  } else if (/イメージソング/.test(roleSource)) {
    role = 'イメージソング';
  } else if (/主題歌|テーマソング|テーマ曲|メインテーマ/.test(roleSource)) {
    role = '主題歌';
  }

  return {
    title: workTitle,
    category,
    ...(role ? { role } : {}),
    isR18,
  };
}

/** Wikipedia の wikitable ブロックを行×列の 2D 配列へ展開する（rowspan / colspan 対応） */
export function parseWikiTable(tableText: string): string[][] {
  const rows: string[][] = [];
  const activeRowspans: Array<{ text: string; remaining: number } | null> = [];

  const lines = tableText.split(/\r?\n/);
  let currentCells: Array<{ text: string; rowspan: number; colspan: number }> = [];
  let inRow = false;

  const flushRow = () => {
    if (!inRow && currentCells.length === 0) {
      return;
    }

    const row: string[] = [];
    let colIdx = 0;

    const fillPendingSpans = () => {
      while (activeRowspans[colIdx] && activeRowspans[colIdx]!.remaining > 0) {
        row.push(activeRowspans[colIdx]!.text);
        activeRowspans[colIdx]!.remaining -= 1;
        if (activeRowspans[colIdx]!.remaining <= 0) {
          activeRowspans[colIdx] = null;
        }
        colIdx += 1;
      }
    };

    for (const cell of currentCells) {
      fillPendingSpans();
      for (let c = 0; c < cell.colspan; c += 1) {
        row.push(cell.text);
        if (cell.rowspan > 1) {
          activeRowspans[colIdx] = {
            text: cell.text,
            remaining: cell.rowspan - 1,
          };
        }
        colIdx += 1;
      }
    }
    fillPendingSpans();

    if (row.some((cell) => cell.trim().length > 0)) {
      rows.push(row);
    }
    currentCells = [];
    inRow = false;
  };

  const parseRawCell = (rawCell: string) => {
    let attrs = '';
    let content = rawCell;
    // 属性部（rowspan="2" style="..."|内容）を安全に分離（内部リンクの | は保護）
    const singlePipeIdx = findAttributePipeIndex(rawCell);
    if (singlePipeIdx !== -1) {
      attrs = rawCell.slice(0, singlePipeIdx);
      content = rawCell.slice(singlePipeIdx + 1);
    }

    const rowspanMatch = attrs.match(/rowspan\s*=\s*"?(\d+)"?/i);
    const colspanMatch = attrs.match(/colspan\s*=\s*"?(\d+)"?/i);
    const rowspan = rowspanMatch ? Math.max(1, Number(rowspanMatch[1])) : 1;
    const colspan = colspanMatch ? Math.max(1, Number(colspanMatch[1])) : 1;

    currentCells.push({
      text: content.trim(),
      rowspan,
      colspan,
    });
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('{|') || line.startsWith('|+')) {
      continue;
    }
    if (line.startsWith('|}')) {
      flushRow();
      break;
    }
    if (line.startsWith('|-')) {
      flushRow();
      inRow = true;
      continue;
    }
    if (line.startsWith('|') || line.startsWith('!')) {
      inRow = true;
      const isHeader = line.startsWith('!');
      const body = line.slice(1);
      const splitter = isHeader ? /!!|\|\|/ : /\|\|/;
      const inlineCells = splitOutsideBrackets(body, splitter);
      for (const cell of inlineCells) {
        parseRawCell(cell);
      }
    } else if (currentCells.length > 0) {
      // 複数行にまたがるセルの続き
      const last = currentCells[currentCells.length - 1]!;
      last.text = `${last.text} ${line}`.trim();
    }
  }

  flushRow();
  return rows;
}

/** [[...]] や {{...}} の外側にあるセル属性区切りの単一 `|` を探す */
function findAttributePipeIndex(cell: string): number {
  let bracketDepth = 0;
  let braceDepth = 0;

  for (let i = 0; i < cell.length; i += 1) {
    const pair = cell.slice(i, i + 2);
    if (pair === '[[' || pair === '{{') {
      if (pair === '[[') bracketDepth += 1;
      else braceDepth += 1;
      i += 1;
      continue;
    }
    if (pair === ']]' || pair === '}}') {
      if (pair === ']]') bracketDepth = Math.max(0, bracketDepth - 1);
      else braceDepth = Math.max(0, braceDepth - 1);
      i += 1;
      continue;
    }
    if (cell[i] === '|' && bracketDepth === 0 && braceDepth === 0) {
      const candidateAttrs = cell.slice(0, i);
      if (
        /(?:rowspan|colspan|style|align|class|width|scope|bgcolor)\s*=/i.test(
          candidateAttrs,
        )
      ) {
        return i;
      }
      return -1;
    }
  }
  return -1;
}

/** [[...]] や {{...}} の外側にある `||` / `!!` でセルを分割する */
function splitOutsideBrackets(input: string, delimiter: RegExp): string[] {
  const parts: string[] = [];
  let bracketDepth = 0;
  let braceDepth = 0;
  let start = 0;

  for (let i = 0; i < input.length; i += 1) {
    const pair = input.slice(i, i + 2);
    if (pair === '[[') {
      bracketDepth += 1;
      i += 1;
      continue;
    }
    if (pair === ']]') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      i += 1;
      continue;
    }
    if (pair === '{{') {
      braceDepth += 1;
      i += 1;
      continue;
    }
    if (pair === '}}') {
      braceDepth = Math.max(0, braceDepth - 1);
      i += 1;
      continue;
    }
    if (bracketDepth === 0 && braceDepth === 0 && delimiter.test(pair)) {
      parts.push(input.slice(start, i));
      start = i + 2;
      i += 1;
    }
  }
  parts.push(input.slice(start));
  return parts;
}

/** Wikitext から見出しセクション単位のブロックを抽出する */
function splitWikiSections(wikitext: string): Array<{
  heading: string;
  level: number;
  body: string;
}> {
  const headingRegex = /^(={2,5})\s*([^=\n]+?)\s*\1\s*$/gm;
  const matches: Array<{ heading: string; level: number; start: number; bodyStart: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = headingRegex.exec(wikitext)) !== null) {
    matches.push({
      heading: cleanWikiText(m[2]!),
      level: m[1]!.length,
      start: m.index,
      bodyStart: m.index + m[0].length,
    });
  }

  return matches.map((entry, idx) => {
    const nextStart = matches[idx + 1]?.start ?? wikitext.length;
    return {
      heading: entry.heading,
      level: entry.level,
      body: wikitext.slice(entry.bodyStart, nextStart),
    };
  });
}

/** 映像ディスク・特典ディスクなど音声ボーカル曲でない見出しを判定する */
function isNonAudioSectionHeading(heading: string): boolean {
  return /(?:^|\b)(?:dvd|bd|blu-ray|映像|ミュージックビデオ|特典映像|ライブ映像|初回限定盤dvd|初回盤dvd|初回盤bd)/i.test(
    heading,
  );
}

/** Wikitext ブロックから `{{tracklist ... }}` テンプレートを解析して楽曲候補を抽出する */
function parseTracklistTemplates(
  sectionBody: string,
  album: AlbumInfo,
  defaultArtist: string | null,
  isIveProduced: boolean | undefined,
  pageTitle: string,
): RawTrackCandidate[] {
  const candidates: RawTrackCandidate[] = [];
  const lowerBody = sectionBody.toLowerCase();
  let searchPos = 0;

  while (searchPos < sectionBody.length) {
    const idx = lowerBody.indexOf('{{tracklist', searchPos);
    if (idx === -1) break;

    // 対応する閉じ `}}` を深さカウントで探す
    let depth = 0;
    let endIdx = -1;
    for (let i = idx; i < sectionBody.length - 1; i += 1) {
      const pair = sectionBody.slice(i, i + 2);
      if (pair === '{{') {
        depth += 1;
        i += 1;
      } else if (pair === '}}') {
        depth -= 1;
        i += 1;
        if (depth === 0) {
          endIdx = i + 1;
          break;
        }
      }
    }
    if (endIdx === -1) break;
    searchPos = endIdx;

    const block = sectionBody.slice(idx + 2, endIdx - 2);
    const params = new Map<string, string>();
    // 行頭の `| key = value` を抽出
    const paramLines = block.split(/\r?\n/);
    let lastKey: string | null = null;
    for (const line of paramLines) {
      const pm = line.match(/^\|\s*([a-zA-Z0-9_]+)\s*=\s*(.*)$/);
      if (pm) {
        lastKey = pm[1]!.toLowerCase();
        params.set(lastKey, pm[2]!.trim());
      } else if (lastKey && !line.trim().startsWith('|') && line.trim()) {
        params.set(lastKey, `${params.get(lastKey) ?? ''} ${line.trim()}`.trim());
      }
    }

    const headline = cleanWikiText(params.get('headline') ?? '');
    if (headline && isNonAudioSectionHeading(headline)) {
      continue;
    }

    const allMusic = parseCreatorList(params.get('all_music') ?? '');
    const allArrangers = parseCreatorList(params.get('all_arrangements') ?? '');

    for (let n = 1; n <= 60; n += 1) {
      const rawTitle = params.get(`title${n}`);
      if (!rawTitle) continue;

      const title = sanitizeSongTitle(rawTitle);
      if (!title) continue;

      const note = params.get(`note${n}`) ?? '';
      const extra = params.get(`extra${n}`) ?? '';
      const music = parseCreatorList(params.get(`music${n}`) ?? '');
      const arranger = parseCreatorList(params.get(`arranger${n}`) ?? '');

      let artists: string[] = [];
      let artistRomaji: string[] = [];
      if (defaultArtist) {
        const parsed = parseArtistNames(defaultArtist);
        artists = parsed.artists;
        artistRomaji = parsed.artistRomaji;
      } else if (extra) {
        const parsed = parseArtistNames(extra);
        artists = parsed.artists;
        artistRomaji = parsed.artistRomaji;
      }

      if (artists.length === 0) {
        continue;
      }

      const tieUp = parseTieUpDescription(note) ?? parseTieUpDescription(extra);

      const candidate: RawTrackCandidate = {
        title,
        artists,
        artistRomaji,
        composers: music.length > 0 ? music : allMusic,
        arrangers: arranger.length > 0 ? arranger : allArrangers,
        albums: [album],
        ...(tieUp ? { tieUp } : {}),
        ...(isIveProduced !== undefined ? { isIveProduced } : {}),
        source: 'wikipedia',
        sourceIds: { wikipedia: pageTitle },
      };

      if (shouldIncludeRawTrack(candidate)) {
        candidates.push(candidate);
      }
    }
  }

  return candidates;
}

/** 番号付きリスト（`# '''曲名''' / アーティスト` 形式）から楽曲候補を抽出する */
function parseNumberedTrackList(
  sectionBody: string,
  album: AlbumInfo,
  defaultArtist: string | null,
  isIveProduced: boolean | undefined,
  pageTitle: string,
): RawTrackCandidate[] {
  const candidates: RawTrackCandidate[] = [];
  const lines = sectionBody.split(/\r?\n/);

  interface TrackItemBuffer {
    headerLine: string;
    subLines: string[];
  }

  const items: TrackItemBuffer[] = [];
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (/^#\s+[^:*#]/.test(trimmed)) {
      items.push({
        headerLine: trimmed.replace(/^#\s+/, ''),
        subLines: [],
      });
    } else if (/^#[:*]/.test(trimmed) && items.length > 0) {
      items[items.length - 1]!.subLines.push(trimmed.replace(/^#[:*]+\s*/, ''));
    }
  }

  for (const item of items) {
    let rawTitlePart = item.headerLine;
    let inlineArtistPart = '';

    // パターン1: '''Title''' / Artist または '''Title'''／Artist
    const boldWithTrailingArtist = item.headerLine.match(
      /^'''(.+?)'''\s*(?:\/|／)\s*(.+)$/,
    );
    if (boldWithTrailingArtist) {
      rawTitlePart = boldWithTrailingArtist[1]!;
      inlineArtistPart = boldWithTrailingArtist[2]!;
    } else {
      // パターン2: '''Title／Artist''' または '''Title / Artist'''
      const boldOnly = item.headerLine.match(/^'''(.+?)'''/);
      const inspectStr = boldOnly ? boldOnly[1]! : item.headerLine;
      const splitByFullwidthSlash = inspectStr.split(/\s*／\s*/);
      if (splitByFullwidthSlash.length === 2 && !defaultArtist) {
        rawTitlePart = splitByFullwidthSlash[0]!;
        inlineArtistPart = splitByFullwidthSlash[1]!;
      } else {
        const splitByHalfSlash = inspectStr.split(/\s+\/\s+/);
        if (splitByHalfSlash.length === 2 && !defaultArtist) {
          rawTitlePart = splitByHalfSlash[0]!;
          inlineArtistPart = splitByHalfSlash[1]!;
        } else {
          rawTitlePart = inspectStr;
        }
      }
    }

    const title = sanitizeSongTitle(rawTitlePart);
    if (!title) continue;

    let artists: string[] = [];
    let artistRomaji: string[] = [];
    const composers: string[] = [];
    const arrangers: string[] = [];
    const albums: AlbumInfo[] = [album];
    let tieUp: TieUpInfo | null = null;

    if (inlineArtistPart) {
      const parsed = parseArtistNames(inlineArtistPart);
      artists = parsed.artists;
      artistRomaji = parsed.artistRomaji;
    }

    for (const sub of item.subLines) {
      const cleanSub = cleanWikiText(sub);
      // ボーカル行（例: 歌：KOTOKO、ボーカル：川田まみ）
      const vocalMatch = cleanSub.match(
        /^(?:歌|ボーカル|ヴォーカル|vocal|vocals)[：:]\s*(.+)$/i,
      );
      if (vocalMatch?.[1]) {
        const parsed = parseArtistNames(vocalMatch[1]);
        if (parsed.artists.length > 0) {
          artists = parsed.artists;
          artistRomaji = parsed.artistRomaji;
        }
        continue;
      }

      // クレジット行
      if (/(?:作曲|編曲|作編曲)[：:]/.test(cleanSub)) {
        const credits = extractCreditsFromLine(cleanSub);
        composers.push(...credits.composers);
        arrangers.push(...credits.arrangers);
      }

      // 収録作品（I've C-VOX 等）
      const sourceAlbumMatch = cleanSub.match(/^収録作品[：:]\s*(.+)$/);
      if (sourceAlbumMatch?.[1]) {
        const extraAlbum = sourceAlbumMatch[1].trim();
        if (extraAlbum && extraAlbum !== album.title) {
          albums.push({ title: extraAlbum });
        }
      }

      // タイアップ
      if (!tieUp) {
        const parsedTieUp = parseTieUpDescription(cleanSub);
        if (parsedTieUp) {
          tieUp = parsedTieUp;
        }
      }
    }

    // コンピレーションアルバムでボーカル記載がないトラック（Overture 等のインスト曲）は除外
    if (artists.length === 0) {
      if (defaultArtist) {
        const parsed = parseArtistNames(defaultArtist);
        artists = parsed.artists;
        artistRomaji = parsed.artistRomaji;
      } else {
        continue;
      }
    }

    const candidate: RawTrackCandidate = {
      title,
      artists,
      artistRomaji,
      composers: Array.from(new Set(composers)),
      arrangers: Array.from(new Set(arrangers)),
      albums,
      ...(tieUp ? { tieUp } : {}),
      ...(isIveProduced !== undefined ? { isIveProduced } : {}),
      source: 'wikipedia',
      sourceIds: { wikipedia: pageTitle },
    };

    if (shouldIncludeRawTrack(candidate)) {
      candidates.push(candidate);
    }
  }

  return candidates;
}

/** セクション内の wikitable ブロック一覧を切り出す */
function extractWikiTables(text: string): string[] {
  const tables: string[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const start = text.indexOf('{|', cursor);
    if (start === -1) break;
    let depth = 0;
    let end = -1;
    for (let i = start; i < text.length - 1; i += 1) {
      const pair = text.slice(i, i + 2);
      if (pair === '{|') {
        depth += 1;
        i += 1;
      } else if (pair === '|}') {
        depth -= 1;
        i += 1;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    if (end === -1) break;
    tables.push(text.slice(start, end));
    cursor = end;
  }
  return tables;
}

/** アルバムページの wikitext を解析してボーカル楽曲候補一覧を返す */
export function parseWikipediaAlbumPage(
  spec: WikipediaAlbumPageSpec,
  wikitext: string,
): RawTrackCandidate[] {
  const albumTitle = spec.albumTitle ?? defaultAlbumTitleFromPage(spec.pageTitle);
  const year = extractInfoboxReleaseYear(wikitext);
  const album: AlbumInfo = year ? { title: albumTitle, year } : { title: albumTitle };

  const sections = splitWikiSections(wikitext);

  // 先に同ページ内の「タイアップ」表を解析して曲名 -> タイアップ辞書を作る
  const tieUpByNormTitle = new Map<string, TieUpInfo>();
  for (const sec of sections) {
    if (!/タイアップ/.test(sec.heading)) continue;
    for (const table of extractWikiTables(sec.body)) {
      const rows = parseWikiTable(table);
      for (const row of rows) {
        if (row.length < 2) continue;
        const songTitle = sanitizeSongTitle(row[0]!);
        if (!songTitle) continue;
        const tieUp = parseTieUpDescription(row[1]!);
        if (!tieUp) continue;
        const key = songTitle.normalize('NFKC').toLowerCase();
        if (!tieUpByNormTitle.has(key)) {
          tieUpByNormTitle.set(key, tieUp);
        }
      }
    }
  }

  // 「収録曲」配下の音声トラックセクションを解析（DVD / BD セクションは除外）
  const collected: RawTrackCandidate[] = [];
  let inTracklistSection = false;
  let tracklistLevel = 2;
  let skipUntilLevel: number | null = null;

  for (const sec of sections) {
    if (/収録曲|収録内容/.test(sec.heading)) {
      inTracklistSection = true;
      tracklistLevel = sec.level;
      skipUntilLevel = null;
    } else if (inTracklistSection && sec.level <= tracklistLevel) {
      inTracklistSection = false;
      skipUntilLevel = null;
    }

    if (!inTracklistSection) continue;

    if (skipUntilLevel !== null) {
      if (sec.level <= skipUntilLevel) {
        skipUntilLevel = null;
      } else {
        continue;
      }
    }

    if (isNonAudioSectionHeading(sec.heading)) {
      skipUntilLevel = sec.level;
      continue;
    }

    const fromTemplates = parseTracklistTemplates(
      sec.body,
      album,
      spec.defaultArtist,
      spec.isIveProduced,
      spec.pageTitle,
    );
    const fromNumbered = parseNumberedTrackList(
      sec.body,
      album,
      spec.defaultArtist,
      spec.isIveProduced,
      spec.pageTitle,
    );
    collected.push(...fromTemplates, ...fromNumbered);
  }

  // アルバムページ内のタイアップ表情報を各トラックへ補完する
  return collected.map((track) => {
    if (track.tieUp) {
      return track;
    }
    const key = track.title.normalize('NFKC').toLowerCase();
    const matchedTieUp =
      tieUpByNormTitle.get(key) ??
      tieUpByNormTitle.get(
        key.replace(/\s*-(?:album\s*mix|remix|mix|ver\.?)-?\s*$/i, '').trim(),
      );
    if (!matchedTieUp) {
      return track;
    }
    const aliases = [...(track.aliases ?? [])];
    if (matchedTieUp.role) {
      aliases.push(`${matchedTieUp.title} ${matchedTieUp.role}`);
    }
    return {
      ...track,
      tieUp: matchedTieUp,
      aliases,
    };
  });
}

/** アーティストページのタイアップ表・シングル表から楽曲候補を抽出する */
export function parseWikipediaArtistPage(
  spec: WikipediaArtistPageSpec,
  wikitext: string,
): RawTrackCandidate[] {
  const sections = splitWikiSections(wikitext);
  const collected: RawTrackCandidate[] = [];
  const defaultArtists = parseArtistNames(spec.artist);

  for (const sec of sections) {
    if (spec.onlySectionPattern) {
      if (!spec.onlySectionPattern.test(sec.heading)) {
        continue;
      }
      // IKU の「I've関連」など箇条書き／表から抽出
      for (const table of extractWikiTables(sec.body)) {
        const rows = parseWikiTable(table);
        for (const row of rows) {
          for (const cell of row) {
            const titleMatch = cleanWikiText(cell).match(/[「『]([^」』]+)[」』]/);
            if (!titleMatch?.[1]) continue;
            const title = sanitizeSongTitle(titleMatch[1]);
            if (!title) continue;
            const candidate: RawTrackCandidate = {
              title,
              artists: defaultArtists.artists,
              artistRomaji: defaultArtists.artistRomaji,
              isIveProduced: true,
              source: 'wikipedia',
              sourceIds: { wikipedia: spec.pageTitle },
            };
            if (shouldIncludeRawTrack(candidate)) {
              collected.push(candidate);
            }
          }
        }
      }
      for (const line of sec.body.split(/\r?\n/)) {
        const cleaned = cleanWikiText(line);
        const matches = cleaned.matchAll(/[「『]([^」』]{2,80})[」』]/g);
        for (const m of matches) {
          const title = sanitizeSongTitle(m[1]!);
          if (!title) continue;
          const candidate: RawTrackCandidate = {
            title,
            artists: defaultArtists.artists,
            artistRomaji: defaultArtists.artistRomaji,
            isIveProduced: true,
            source: 'wikipedia',
            sourceIds: { wikipedia: spec.pageTitle },
          };
          if (shouldIncludeRawTrack(candidate)) {
            collected.push(candidate);
          }
        }
      }
      continue;
    }

    // 1. タイアップ一覧テーブル
    if (/タイアップ/.test(sec.heading)) {
      for (const table of extractWikiTables(sec.body)) {
        const rows = parseWikiTable(table);
        if (rows.length < 2) continue;

        const header = rows[0]!.map((h) => cleanWikiText(h));
        let songCol = header.findIndex((h) => /曲名|楽曲|タイトル/.test(h));
        let tieUpCol = header.findIndex((h) => /タイアップ|作品/.test(h));
        if (songCol === -1) songCol = 0;
        if (tieUpCol === -1) tieUpCol = 1;

        for (let r = 1; r < rows.length; r += 1) {
          const row = rows[r]!;
          const rawSong = row[songCol];
          const rawTieUp = row[tieUpCol];
          if (!rawSong) continue;

          const title = sanitizeSongTitle(rawSong);
          if (!title) continue;

          const tieUp = rawTieUp ? parseTieUpDescription(rawTieUp) : null;
          const aliases: string[] = [];
          if (tieUp?.role) {
            aliases.push(`${tieUp.title} ${tieUp.role}`);
          }

          const candidate: RawTrackCandidate = {
            title,
            artists: defaultArtists.artists,
            artistRomaji: defaultArtists.artistRomaji,
            aliases,
            ...(tieUp ? { tieUp } : {}),
            ...(spec.isIveProduced !== undefined
              ? { isIveProduced: spec.isIveProduced }
              : {}),
            source: 'wikipedia',
            sourceIds: { wikipedia: spec.pageTitle },
          };

          if (shouldIncludeRawTrack(candidate)) {
            collected.push(candidate);
          }
        }
      }
    }

    // 2. シングル・配信限定シングル一覧テーブル（アルバム未収録の最新シングル等を網羅）
    if (
      spec.includeSingles &&
      /(?:シングル|配信限定)/.test(sec.heading) &&
      !/(?:映像|キャラクター|参加作品|歌詞提供|カバー)/.test(sec.heading)
    ) {
      for (const table of extractWikiTables(sec.body)) {
        const rows = parseWikiTable(table);
        if (rows.length < 2) continue;

        const header = rows[0]!.map((h) => cleanWikiText(h));
        const titleCol = header.findIndex((h) => /タイトル|曲名|楽曲/.test(h));
        if (titleCol === -1) continue;
        const dateCol = header.findIndex((h) => /発売日|配信日|リリース/.test(h));

        for (let r = 1; r < rows.length; r += 1) {
          const row = rows[r]!;
          const rawCell = row[titleCol];
          if (!rawCell) continue;

          // 両A面シングル（例: "A / B"）を個別曲名として安全に分割
          const cleanedCell = cleanWikiText(rawCell);
          const dateText = dateCol >= 0 ? cleanWikiText(row[dateCol] ?? '') : '';
          const yearMatch = dateText.match(/(199\d|20[0-3]\d)/);
          const year = yearMatch ? Number(yearMatch[1]) : undefined;

          // 両A面シングル（"A / B" や "A／B"）を個別曲名として安全に分割
          const singleTitles = cleanedCell.includes(' / ')
            ? cleanedCell.split(' / ')
            : cleanedCell.includes('／')
              ? cleanedCell.split('／')
              : [cleanedCell];

          for (const rawTitle of singleTitles) {
            const title = sanitizeSongTitle(rawTitle);
            if (!title) continue;

            const candidate: RawTrackCandidate = {
              title,
              artists: defaultArtists.artists,
              artistRomaji: defaultArtists.artistRomaji,
              albums: [year ? { title, year } : { title }],
              ...(spec.isIveProduced !== undefined
                ? { isIveProduced: spec.isIveProduced }
                : {}),
              source: 'wikipedia',
              sourceIds: { wikipedia: spec.pageTitle },
            };

            if (shouldIncludeRawTrack(candidate)) {
              collected.push(candidate);
            }
          }
        }
      }
    }
  }

  return collected;
}

export interface WikipediaCollectOptions {
  /** キャッシュインスタンス（省略時は data/.cache を使用） */
  cache?: FileCache;
  /** レートリミッタ（省略時は 400ms 間隔） */
  rateLimiter?: RateLimiter;
  /** テスト用 fetch 差し替え */
  fetchFn?: FetchLike;
  /** 対象アルバムページ一覧の上書き（テスト用） */
  albumPages?: readonly WikipediaAlbumPageSpec[];
  /** 対象アーティストページ一覧の上書き（テスト用） */
  artistPages?: readonly WikipediaArtistPageSpec[];
}

/** 複数ページの wikitext を MediaWiki API でバッチ取得する（20 ページ単位） */
async function fetchWikiPagesBatch(
  titles: string[],
  options: {
    cache: FileCache;
    rateLimiter: RateLimiter;
    fetchFn?: FetchLike;
  },
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const batchSize = 15;

  for (let i = 0; i < titles.length; i += batchSize) {
    const batch = titles.slice(i, i + batchSize);
    const url = `${JA_WIKIPEDIA_API_BASE}?action=query&titles=${encodeURIComponent(batch.join('|'))}&prop=revisions&rvprop=content&rvslots=main&redirects=1&format=json`;

    try {
      const data = await fetchJsonWithCache<MediaWikiRevisionsResponse>({
        namespace: 'ja-wikipedia',
        url,
        init: {
          headers: {
            'User-Agent': PIPELINE_USER_AGENT,
          },
        },
        cache: options.cache,
        rateLimiter: options.rateLimiter,
        fetchFn: options.fetchFn,
      });

      // normalized (先頭大文字化等) と redirects の両方を逆引きして元の指定タイトルでも引けるようにする
      const aliasesByTarget = new Map<string, string[]>();
      const addAlias = (target: string, from: string) => {
        const list = aliasesByTarget.get(target) ?? [];
        list.push(from);
        aliasesByTarget.set(target, list);
      };
      for (const norm of data.query?.normalized ?? []) {
        addAlias(norm.to, norm.from);
      }
      for (const rd of data.query?.redirects ?? []) {
        addAlias(rd.to, rd.from);
        for (const upstream of aliasesByTarget.get(rd.from) ?? []) {
          addAlias(rd.to, upstream);
        }
      }

      for (const page of Object.values(data.query?.pages ?? {})) {
        if (!page.title || page.missing !== undefined) continue;
        const content =
          page.revisions?.[0]?.slots?.main?.['*'] ??
          page.revisions?.[0]?.['*'] ??
          '';
        if (!content) continue;
        result.set(page.title, content);
        for (const alias of aliasesByTarget.get(page.title) ?? []) {
          result.set(alias, content);
        }
      }
    } catch (error) {
      console.warn(
        `[Wikipedia] バッチ取得に失敗しました (${batch[0]} 他):`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  return result;
}

/**
 * 日本語 Wikipedia（CC-BY-SA）から I've 制作ボーカル曲＋KOTOKO 全曲を体系的に収集する
 */
export async function collectWikipediaCatalog(
  options: WikipediaCollectOptions = {},
): Promise<RawTrackCandidate[]> {
  const cache = options.cache ?? new FileCache();
  const rateLimiter = options.rateLimiter ?? new RateLimiter(400);
  const albumPages = options.albumPages ?? WIKIPEDIA_ALBUM_PAGES;
  const artistPages = options.artistPages ?? WIKIPEDIA_ARTIST_PAGES;

  const allTitles = Array.from(
    new Set([
      ...albumPages.map((a) => a.pageTitle),
      ...artistPages.map((a) => a.pageTitle),
    ]),
  );

  const pageMap = await fetchWikiPagesBatch(allTitles, {
    cache,
    rateLimiter,
    fetchFn: options.fetchFn,
  });

  const collected: RawTrackCandidate[] = [];

  // 1. アルバムページ（クレジット・収録CD・正確なトラックリスト）を先に収集
  for (const spec of albumPages) {
    const wikitext = pageMap.get(spec.pageTitle);
    if (!wikitext) continue;
    const tracks = parseWikipediaAlbumPage(spec, wikitext);
    collected.push(...tracks);
  }

  // 2. アーティストページ（タイアップ作品名・シングル）を収集
  for (const spec of artistPages) {
    const wikitext = pageMap.get(spec.pageTitle);
    if (!wikitext) continue;
    const tracks = parseWikipediaArtistPage(spec, wikitext);
    collected.push(...tracks);
  }

  // I've クリエイター名義の作曲・編曲がある楽曲は明示的に isIveProduced を補完
  return collected.map((track) => {
    if (track.isIveProduced !== undefined) {
      return track;
    }
    const credits = [...(track.composers ?? []), ...(track.arrangers ?? [])].map(
      (c) => c.normalize('NFKC').toLowerCase(),
    );
    if (credits.some((c) => IVE_CREATOR_NAMES.has(c))) {
      return { ...track, isIveProduced: true };
    }
    return track;
  });
}
