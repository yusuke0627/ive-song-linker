import type {
  AlbumInfo,
  PlatformLink,
  TieUpInfo,
  TrackAvailability,
  TrackLinks,
  TrackVersionType,
} from '../../src/types/track';

/** 楽曲候補の取得元ソース種別 */
export type RawTrackSource =
  | 'seed'
  | 'musicbrainz'
  | 'wikidata'
  | 'vndb'
  | 'wikipedia'
  | 'manual';

/** 各外部ソースのレコード識別子 */
export interface TrackSourceIds {
  /** MusicBrainz Recording MBID */
  musicbrainz?: string;
  /** Wikidata QID */
  wikidata?: string;
  /** VNDB 作品 ID（例: v1234） */
  vndb?: string;
  /** 日本語 Wikipedia ページタイトル */
  wikipedia?: string;
}

/** 収集ステージで正規化・統合される前の生楽曲候補 */
export interface RawTrackCandidate {
  /** 明示的な安定 ID（未指定の場合はマージ時に決定論的に生成） */
  id?: string;
  /** 曲名 */
  title: string;
  /** 検索用に正規化された曲名（未指定時はマージ時に生成） */
  titleNorm?: string;
  /** かな読み */
  titleKana?: string;
  /** ローマ字表記 */
  titleRomaji?: string;
  /** 別名・略称・タイアップ通称 */
  aliases?: string[];
  /** ボーカル／アーティスト名一覧 */
  artists: string[];
  /** アーティストのローマ字／英語表記一覧 */
  artistRomaji?: string[];
  /** 作曲者一覧 */
  composers?: string[];
  /** 編曲者一覧 */
  arrangers?: string[];
  /** タイアップ作品情報 */
  tieUp?: TieUpInfo | null;
  /** 収録アルバム／シングル一覧 */
  albums?: AlbumInfo[];
  /** バージョン種別 */
  versionType?: TrackVersionType;
  /** 親となる原曲 ID */
  parentId?: string | null;
  /** プラットフォーム別配信状態（部分指定可） */
  availability?: Partial<TrackAvailability>;
  /** プラットフォーム別直リンク */
  links?: TrackLinks;
  /** 取得元ソース */
  source: RawTrackSource;
  /** 外部ソース固有 ID */
  sourceIds?: TrackSourceIds;
  /** インストゥルメンタル／BGM 判定フラグ */
  isInstrumental?: boolean;
  /** ライブ音源判定フラグ */
  isLive?: boolean;
  /** ゲームサイズ／TVサイズ単体判定フラグ */
  isGameSize?: boolean;
  /** I've 制作楽曲かどうかの明示フラグ（不明時は undefined） */
  isIveProduced?: boolean;
  /** MusicBrainz 等の曖昧さ回避メモ */
  disambiguation?: string;
  /** 外部ソースのタグ一覧 */
  tags?: string[];
  /** 楽曲長（ミリ秒） */
  durationMs?: number;
}

/** 配信照合対象プラットフォーム */
export type StreamingPlatform = 'spotify' | 'youtubeMusic';

/** ストリーミングサービス検索から返却された照合候補 */
export interface StreamingCandidate {
  /** プラットフォーム種別 */
  platform: StreamingPlatform;
  /** プラットフォーム固有のトラック／動画 ID */
  id: string;
  /** 楽曲直リンク URL */
  url: string;
  /** 候補曲名 */
  title: string;
  /** 候補アーティスト名一覧 */
  artists: string[];
  /** 収録アルバム名（任意） */
  album?: string;
  /** 楽曲長（ミリ秒、任意） */
  durationMs?: number;
  /** YouTube Music のチャンネル名（例: "KOTOKO - Topic"） */
  channelName?: string;
  /** 公式アーティストチャンネル判定フラグ */
  isOfficialArtistChannel?: boolean;
  /** Topic チャンネル判定フラグ */
  isTopicChannel?: boolean;
  /** YouTube Music 検索結果種別 */
  resultType?: 'song' | 'video' | 'album' | 'artist' | 'other';
}

/** 厳格照合スコアの判定結果 */
export interface StreamingMatchScore {
  /** 厳格閾値を満たして採用可能か */
  accepted: boolean;
  /** 総合一致スコア（0.0 〜 1.0） */
  score: number;
  /** 曲名一致スコア（0.0 〜 1.0） */
  titleScore: number;
  /** アーティスト一致スコア（0.0 〜 1.0） */
  artistScore: number;
  /** 採否の判定理由 */
  reason: string;
}

/** 自動配信リンク照合の結果（自動照合は unreleased を返さず unverified に倒す） */
export interface StreamingResolutionResult {
  /** 照合ステータス（確認済み直リンクは available、確信度不足は unverified） */
  status: 'available' | 'unverified';
  /** 検証済み直リンク（available 時のみ設定） */
  link?: PlatformLink;
  /** 採用候補のスコア（任意） */
  score?: number;
  /** 採用された候補メタデータ（任意） */
  matchedCandidate?: StreamingCandidate;
}

/** 外部オープン API（Wikidata / VNDB / Wikipedia）から補完されるメタデータ */
export interface MetadataEnrichment {
  /** かな読み */
  titleKana?: string;
  /** ローマ字表記 */
  titleRomaji?: string;
  /** 追加エイリアス */
  aliases?: string[];
  /** タイアップ情報（VNDB の isR18 判定を含む） */
  tieUp?: TieUpInfo | null;
  /** 収録アルバム情報 */
  albums?: AlbumInfo[];
  /** 作曲者一覧 */
  composers?: string[];
  /** 編曲者一覧 */
  arrangers?: string[];
  /** 外部ソース固有 ID */
  sourceIds?: TrackSourceIds;
}

/** テスト時に差し替え可能な fetch 関数型 */
export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;
