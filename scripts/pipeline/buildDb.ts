import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_MAX_GZIP_BYTES,
  assertGzipBudget,
  validateTrackDatabase,
} from '../../src/schema/trackSchema';
import type {
  TrackDatabase,
  TrackOverridesFile,
} from '../../src/types/track';
import { FileCache } from './cache';
import { mergeCatalog } from './merge';
import { resolveSpotifyTrack } from './resolvers/spotify';
import {
  createLocalYtMusicSearchRunner,
  resolveYtMusicTrack,
} from './resolvers/ytmusic';
import { enrichTrackMetadata } from './sources/metadata';
import { collectMusicBrainzTracks } from './sources/musicbrainz';
import type { RawTrackCandidate } from './types';

export type BuildMode = 'seed-only' | 'live';

export interface BuildDatabaseOptions {
  /** 実行モード（seed-only: 完全オフライン / live: オープンAPI＋ローカルリンク照合） */
  mode?: BuildMode;
  /** シード楽曲 JSON のパス（デフォルト data/seed-tracks.json） */
  seedPath?: string;
  /** 手動オーバーライド JSON のパス（デフォルト data/overrides.json） */
  overridesPath?: string;
  /** 出力先 JSON パス（デフォルト public/data/tracks.json） */
  outputPath?: string;
  /** gzip 圧縮後のサイズ予算（デフォルト 512,000 bytes） */
  maxGzipBytes?: number;
  /** live モード時にローカル YouTube Music 照合も実行するか */
  withYtMusic?: boolean;
  /** live モード時に 1 アーティストあたり取得する MusicBrainz 件数上限 */
  maxPerArtist?: number;
  /** テスト用の固定生成日時 */
  generatedAt?: string;
}

export interface BuildDatabaseResult {
  /** 実行モード */
  mode: BuildMode;
  /** 出力先ファイルパス */
  outputPath: string;
  /** 出力した楽曲数 */
  trackCount: number;
  /** gzip 圧縮後バイト数 */
  gzipBytes: number;
  /** 検証済み TrackDatabase */
  database: TrackDatabase;
}

/** シード JSON を読み込み、RawTrackCandidate 配列へ変換する */
function loadSeedTracks(seedPath: string): {
  generatedAt: string;
  tracks: RawTrackCandidate[];
} {
  const raw = readFileSync(seedPath, 'utf8');
  const parsed = validateTrackDatabase(JSON.parse(raw));
  return {
    generatedAt: parsed.generatedAt,
    tracks: parsed.tracks.map((track) => ({
      ...track,
      source: 'seed' as const,
    })),
  };
}

/** data/overrides.json を読み込む（未存在時は空オブジェクトを返す） */
function loadOverrides(overridesPath: string): TrackOverridesFile {
  if (!existsSync(overridesPath)) {
    return {
      version: 1,
      overrides: {},
      manualTracks: [],
    };
  }
  const raw = readFileSync(overridesPath, 'utf8');
  return JSON.parse(raw) as TrackOverridesFile;
}

/**
 * 楽曲データベースをビルドして検証し、静的配信用 JSON を書き出す
 * - `--seed-only`（デフォルト）: API キー不要・ネットワーク不要の CI 安全ビルド
 * - `--live`: MusicBrainz / Wikidata / VNDB v2 / 日本語 Wikipedia 収集＋ローカル配信リンク照合
 */
export async function buildDatabase(
  options: BuildDatabaseOptions = {},
): Promise<BuildDatabaseResult> {
  const mode: BuildMode = options.mode ?? 'seed-only';
  const seedPath = options.seedPath ?? resolve(process.cwd(), 'data/seed-tracks.json');
  const overridesPath =
    options.overridesPath ?? resolve(process.cwd(), 'data/overrides.json');
  const outputPath =
    options.outputPath ?? resolve(process.cwd(), 'public/data/tracks.json');
  const maxGzipBytes = options.maxGzipBytes ?? DEFAULT_MAX_GZIP_BYTES;

  const seed = loadSeedTracks(seedPath);
  const overrides = loadOverrides(overridesPath);
  const rawCandidates: RawTrackCandidate[] = [...seed.tracks];

  if (mode === 'live') {
    const cache = new FileCache();
    const mbTracks = await collectMusicBrainzTracks({
      cache,
      maxPerArtist: options.maxPerArtist ?? 50,
    });

    const ytSearchRunner =
      options.withYtMusic && process.env.CI !== 'true'
        ? createLocalYtMusicSearchRunner({ cache })
        : undefined;

    for (const mbTrack of mbTracks) {
      const enriched = await enrichTrackMetadata(mbTrack, { cache });
      const spotifyRes = await resolveSpotifyTrack(enriched, { cache });
      const ytRes = ytSearchRunner
        ? await resolveYtMusicTrack(enriched, { searchRunner: ytSearchRunner })
        : { status: 'unverified' as const, link: undefined };

      rawCandidates.push({
        ...enriched,
        availability: {
          spotify: spotifyRes.status,
          youtubeMusic: ytRes.status,
        },
        links: {
          ...(spotifyRes.link ? { spotify: spotifyRes.link } : {}),
          ...(ytRes.link ? { youtubeMusic: ytRes.link } : {}),
        },
      });
    }
  }

  const generatedAt =
    options.generatedAt ??
    (mode === 'seed-only' ? seed.generatedAt : new Date().toISOString());

  const database = mergeCatalog(rawCandidates, overrides, { generatedAt });
  const validated = validateTrackDatabase(database);
  const serialized = JSON.stringify(validated);
  const { gzipBytes } = assertGzipBudget(serialized, maxGzipBytes);

  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, serialized, 'utf8');

  return {
    mode,
    outputPath,
    trackCount: validated.tracks.length,
    gzipBytes,
    database: validated,
  };
}

/** CLI 引数をパースする */
export function parseCliArgs(argv: string[]): BuildDatabaseOptions {
  const options: BuildDatabaseOptions = {
    mode: 'seed-only',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--live') {
      options.mode = 'live';
    } else if (arg === '--seed-only') {
      options.mode = 'seed-only';
    } else if (arg === '--with-ytmusic') {
      options.withYtMusic = true;
    } else if (arg === '--out' && argv[i + 1]) {
      options.outputPath = resolve(process.cwd(), argv[i + 1]!);
      i += 1;
    } else if (arg === '--seed' && argv[i + 1]) {
      options.seedPath = resolve(process.cwd(), argv[i + 1]!);
      i += 1;
    } else if (arg === '--overrides' && argv[i + 1]) {
      options.overridesPath = resolve(process.cwd(), argv[i + 1]!);
      i += 1;
    } else if (arg === '--max-gzip-bytes' && argv[i + 1]) {
      options.maxGzipBytes = Number(argv[i + 1]);
      i += 1;
    }
  }

  return options;
}

/** CLI エントリポイント判定（テストからの import 時は自動実行しない） */
const isMainModule =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const options = parseCliArgs(process.argv.slice(2));
  buildDatabase(options)
    .then((result) => {
      console.log(
        `楽曲DBビルド完了 [${result.mode}]: ${result.trackCount} 曲 -> ${result.outputPath} (gzip: ${result.gzipBytes} / ${options.maxGzipBytes ?? DEFAULT_MAX_GZIP_BYTES} bytes)`,
      );
    })
    .catch((error: unknown) => {
      console.error('楽曲DBビルドに失敗しました:', error);
      process.exitCode = 1;
    });
}
