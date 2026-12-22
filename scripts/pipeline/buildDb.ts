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
import { enrichCatalogWithVndb } from './sources/metadata';
import { collectMusicBrainzTracks } from './sources/musicbrainz';
import { collectWikipediaCatalog } from './sources/wikipedia';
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

/** シード JSON のテスト用ダミーリンク（*Seed* 等）を live ビルド時に除去する */
function stripSyntheticSeedLinks(track: RawTrackCandidate): RawTrackCandidate {
  const isSyntheticId = (id?: string) =>
    Boolean(id && /(?:Seed\d+|Rmx001|Sd0007|LightMyF002|ShootStr003|Hishoku0004|RedFrac0005)$/i.test(id));

  const spSynthetic = isSyntheticId(track.links?.spotify?.id);
  const ytSynthetic = isSyntheticId(track.links?.youtubeMusic?.id);

  if (!spSynthetic && !ytSynthetic) {
    return track;
  }

  return {
    ...track,
    availability: {
      spotify: spSynthetic ? 'unverified' : track.availability?.spotify ?? 'unverified',
      youtubeMusic: ytSynthetic
        ? 'unverified'
        : track.availability?.youtubeMusic ?? 'unverified',
    },
    links: {
      ...(!spSynthetic && track.links?.spotify ? { spotify: track.links.spotify } : {}),
      ...(!ytSynthetic && track.links?.youtubeMusic
        ? { youtubeMusic: track.links.youtubeMusic }
        : {}),
    },
  };
}

/**
 * 楽曲データベースをビルドして検証し、静的配信用 JSON を書き出す
 * - `--seed-only`（デフォルト）: API キー不要・ネットワーク不要の CI 安全ビルド
 * - `--live`: 日本語 Wikipedia (CC-BY-SA) / MusicBrainz / VNDB v2 収集＋ローカル配信リンク照合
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
  const rawCandidates: RawTrackCandidate[] =
    mode === 'live'
      ? seed.tracks.map(stripSyntheticSeedLinks)
      : [...seed.tracks];

  if (mode === 'live') {
    const cache = new FileCache();

    // 1. 日本語 Wikipedia（CC-BY-SA）から I've コンピ＆主要歌姫＋KOTOKO 全曲ディスコグラフィを収集
    console.log('[live] 1/4 日本語 Wikipedia から I\'ve / KOTOKO カタログを収集中...');
    const wikiTracks = await collectWikipediaCatalog({ cache });
    console.log(`[live]   Wikipedia 収集完了: ${wikiTracks.length} 件（重複統合前）`);

    // 2. MusicBrainz API から主要歌姫のレコーディングを補完収集（503 時は安全にスキップ継続）
    console.log('[live] 2/4 MusicBrainz API から補完レコーディングを収集中...');
    const mbTracks = await collectMusicBrainzTracks({
      cache,
      maxPerArtist: options.maxPerArtist ?? 200,
    });
    console.log(`[live]   MusicBrainz 収集完了: ${mbTracks.length} 件（重複統合前）`);

    // 3. 先に重複統合してユニーク楽曲集合を作り、VNDB / 配信リンク照合の無駄な重複リクエストを排除する
    const preMergedDb = mergeCatalog(
      [...rawCandidates, ...wikiTracks, ...mbTracks],
      undefined,
      { generatedAt: new Date().toISOString() },
    );
    const uniqueCandidates: RawTrackCandidate[] = preMergedDb.tracks.map((track) => ({
      ...track,
      source: 'wikipedia' as const,
    }));
    console.log(`[live]   重複統合後ユニーク楽曲数: ${uniqueCandidates.length} 曲`);

    // 4. PC ゲームタイアップを一意に集約して VNDB API v2 で R-18 判定を一括補完
    console.log('[live] 3/4 VNDB API v2 で PC ゲーム作品の isR18 判定を照合中...');
    const vndbResult = await enrichCatalogWithVndb(uniqueCandidates, { cache });
    console.log(
      `[live]   VNDB 照合完了: ${vndbResult.queriedGames} 作品照会 / R-18 検出 ${vndbResult.r18GamesDetected} 作品`,
    );

    // 5. ローカル配信リンク照合（Spotify は環境変数設定時のみ、YouTube Music は非 CI ローカル実行時）
    const hasSpotifyCreds = Boolean(
      process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET,
    );
    const enableYtMusic =
      (options.withYtMusic ?? true) && process.env.CI !== 'true';
    const ytSearchRunner = enableYtMusic
      ? createLocalYtMusicSearchRunner({ cache })
      : undefined;

    console.log(
      `[live] 4/4 配信リンク照合開始 (YouTube Music: ${enableYtMusic ? 'ON' : 'OFF'}, Spotify: ${hasSpotifyCreds ? 'ON' : 'OFF (未設定)'})...`,
    );

    let ytAvailableCount = 0;
    let spAvailableCount = 0;
    const resolvedCandidates: RawTrackCandidate[] = [];

    for (let i = 0; i < vndbResult.tracks.length; i += 1) {
      const track = vndbResult.tracks[i]!;
      const spotifyRes = hasSpotifyCreds
        ? await resolveSpotifyTrack(track, { cache })
        : {
            status:
              track.availability?.spotify === 'available'
                ? ('available' as const)
                : ('unverified' as const),
            link: track.links?.spotify,
          };

      const ytRes = ytSearchRunner
        ? await resolveYtMusicTrack(track, { searchRunner: ytSearchRunner })
        : {
            status:
              track.availability?.youtubeMusic === 'available'
                ? ('available' as const)
                : ('unverified' as const),
            link: track.links?.youtubeMusic,
          };

      if (ytRes.status === 'available') ytAvailableCount += 1;
      if (spotifyRes.status === 'available') spAvailableCount += 1;

      if ((i + 1) % 100 === 0 || i + 1 === vndbResult.tracks.length) {
        console.log(
          `[live]   進捗 ${i + 1}/${vndbResult.tracks.length} 曲 (YT Music 確定: ${ytAvailableCount}, Spotify 確定: ${spAvailableCount})`,
        );
      }

      // 既存の確定 unreleased 状態（シード由来等）は自動照合の unverified で潰さない
      const finalSpStatus =
        spotifyRes.status === 'available'
          ? 'available'
          : track.availability?.spotify === 'unreleased'
            ? 'unreleased'
            : 'unverified';
      const finalYtStatus =
        ytRes.status === 'available'
          ? 'available'
          : track.availability?.youtubeMusic === 'unreleased'
            ? 'unreleased'
            : 'unverified';

      resolvedCandidates.push({
        ...track,
        availability: {
          spotify: finalSpStatus,
          youtubeMusic: finalYtStatus,
        },
        links: {
          ...(finalSpStatus === 'available' && spotifyRes.link
            ? { spotify: spotifyRes.link }
            : {}),
          ...(finalYtStatus === 'available' && ytRes.link
            ? { youtubeMusic: ytRes.link }
            : {}),
        },
      });
    }

    rawCandidates.length = 0;
    rawCandidates.push(...resolvedCandidates);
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
    } else if (arg === '--no-ytmusic') {
      options.withYtMusic = false;
    } else if (arg === '--max-per-artist' && argv[i + 1]) {
      options.maxPerArtist = Number(argv[i + 1]);
      i += 1;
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
