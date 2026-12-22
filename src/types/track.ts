/** 各ストリーミングサービスにおける楽曲の配信状態（3値管理） */
export type AvailabilityState = 'available' | 'unreleased' | 'unverified';

/** タイアップ作品のカテゴリ */
export type TieUpCategory =
  | 'anime'
  | 'pc-game'
  | 'game'
  | 'movie'
  | 'ova'
  | 'other';

/** タイアップ作品情報 */
export interface TieUpInfo {
  /** 作品タイトル */
  title: string;
  /** 作品カテゴリ */
  category: TieUpCategory;
  /** 起用区分（例: OP, ED, 挿入歌, 主題歌） */
  role?: string;
  /** R-18 作品フラグ（true の場合は全体 R-18 トグル OFF 時に作品名を伏せる） */
  isR18: boolean;
}

/** 収録アルバム／シングル／CD 情報 */
export interface AlbumInfo {
  /** アルバムまたは CD のタイトル */
  title: string;
  /** 発売年（西暦、不明な場合は省略） */
  year?: number;
}

/** 各ストリーミングサービスの直リンク情報 */
export interface PlatformLink {
  /** プラットフォームの楽曲直リンク URL */
  url: string;
  /** プラットフォーム固有のトラック／動画 ID */
  id: string;
  /** 厳格照合または手動確認済みの検証フラグ */
  verified: boolean;
}

/** プラットフォーム別直リンク集 */
export interface TrackLinks {
  /** Spotify 直リンク（配信確認済み時） */
  spotify?: PlatformLink;
  /** YouTube Music 直リンク（配信確認済み時） */
  youtubeMusic?: PlatformLink;
}

/** プラットフォーム別配信状態 */
export interface TrackAvailability {
  /** Spotify の配信状態 */
  spotify: AvailabilityState;
  /** YouTube Music の配信状態 */
  youtubeMusic: AvailabilityState;
}

/** 楽曲バージョンの種別 */
export type TrackVersionType =
  | 'original'
  | 'remix'
  | 'short'
  | 'acoustic'
  | 'cover';

/** 楽曲データベースの1レコード */
export interface TrackRecord {
  /** 一意な楽曲ID（例: "ive-kotoko-re-sublimity"） */
  id: string;
  /** 正式曲名 */
  title: string;
  /** 検索用に正規化された曲名 */
  titleNorm: string;
  /** かな読み（不明な場合は空文字） */
  titleKana: string;
  /** ローマ字表記（不明な場合は空文字） */
  titleRomaji: string;
  /** 略称・表記ゆれ・タイアップ通称などのエイリアス一覧 */
  aliases: string[];
  /** ボーカル／アーティスト名一覧 */
  artists: string[];
  /** アーティストのローマ字／英語表記一覧 */
  artistRomaji: string[];
  /** 作曲者一覧 */
  composers: string[];
  /** 編曲者一覧 */
  arrangers: string[];
  /** タイアップ作品情報（ノンタイアップ曲は null） */
  tieUp: TieUpInfo | null;
  /** 代表収録アルバム／CD 一覧 */
  albums: AlbumInfo[];
  /** バージョン種別 */
  versionType: TrackVersionType;
  /** リミックス等の親となる原曲 ID（原曲の場合は null） */
  parentId: string | null;
  /** 各プラットフォームの配信状態 */
  availability: TrackAvailability;
  /** 各プラットフォームの直リンク情報 */
  links: TrackLinks;
}

/** フロントエンドへ同梱する事前構築済み楽曲データベース */
export interface TrackDatabase {
  /** データベーススキーマバージョン */
  version: number;
  /** データベース生成日時（ISO 8601 形式） */
  generatedAt: string;
  /** 楽曲レコード一覧 */
  tracks: TrackRecord[];
}

/** data/overrides.json で既存楽曲へ適用する手動上書きパッチ */
export type TrackOverridePatch = Partial<Omit<TrackRecord, 'id'>>;

/** data/overrides.json のルート構造 */
export interface TrackOverridesFile {
  /** オーバーライド定義のスキーマバージョン */
  version: number;
  /** 楽曲IDをキーとした手動上書きマップ */
  overrides: Record<string, TrackOverridePatch>;
  /** 自動収集ソースに含まれない手動追加楽曲レコード一覧 */
  manualTracks: TrackRecord[];
}
