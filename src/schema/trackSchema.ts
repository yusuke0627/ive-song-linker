import { gzipSync } from 'node:zlib';
import { z } from 'zod';
import type { TrackDatabase } from '../types/track';

/** デフォルトの gzip 圧縮後サイズ上限（500KB = 512,000 バイト） */
export const DEFAULT_MAX_GZIP_BYTES = 512_000;

/** Spotify トラック直リンク URL のパス形式パターン */
const SPOTIFY_TRACK_PATH_PATTERN = /^\/(?:intl-[a-z]{2}\/)?track\/[A-Za-z0-9]+$/;

/** YouTube Music 動画 ID の形式パターン */
const YOUTUBE_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{6,}$/;

/** 有効な Spotify トラック直リンク URL かを検証する */
export function isValidSpotifyTrackUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'open.spotify.com' &&
      SPOTIFY_TRACK_PATH_PATTERN.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

/** 有効な YouTube Music 楽曲直リンク URL かを検証する */
export function isValidYouTubeMusicUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    const videoId = parsed.searchParams.get('v');
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'music.youtube.com' &&
      parsed.pathname === '/watch' &&
      videoId !== null &&
      YOUTUBE_VIDEO_ID_PATTERN.test(videoId)
    );
  } catch {
    return false;
  }
}

export const availabilityStateSchema = z.enum([
  'available',
  'unreleased',
  'unverified',
]);

export const tieUpCategorySchema = z.enum([
  'anime',
  'pc-game',
  'game',
  'movie',
  'ova',
  'other',
]);

export const tieUpInfoSchema = z.object({
  title: z.string().min(1),
  category: tieUpCategorySchema,
  role: z.string().min(1).optional(),
  isR18: z.boolean(),
});

export const albumInfoSchema = z.object({
  title: z.string().min(1),
  year: z.number().int().min(1990).max(2100).optional(),
});

export const platformLinkSchema = z.object({
  url: z.string().url(),
  id: z.string().min(1),
  verified: z.boolean(),
});

export const trackLinksSchema = z.object({
  spotify: platformLinkSchema.optional(),
  youtubeMusic: platformLinkSchema.optional(),
});

export const trackAvailabilitySchema = z.object({
  spotify: availabilityStateSchema,
  youtubeMusic: availabilityStateSchema,
});

export const trackVersionTypeSchema = z.enum([
  'original',
  'remix',
  'short',
  'acoustic',
  'cover',
]);

export const trackRecordSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    titleNorm: z.string().min(1),
    titleKana: z.string().default(''),
    titleRomaji: z.string().default(''),
    aliases: z.array(z.string().min(1)),
    artists: z.array(z.string().min(1)).min(1),
    artistRomaji: z.array(z.string().min(1)),
    composers: z.array(z.string().min(1)),
    arrangers: z.array(z.string().min(1)),
    tieUp: tieUpInfoSchema.nullable(),
    albums: z.array(albumInfoSchema),
    versionType: trackVersionTypeSchema,
    parentId: z.string().min(1).nullable(),
    availability: trackAvailabilitySchema,
    links: trackLinksSchema,
  })
  .superRefine((track, ctx) => {
    // 自己参照の parentId を禁止する
    if (track.parentId !== null && track.parentId === track.id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['parentId'],
        message: 'parentId に自分自身の id は指定できません。',
      });
    }

    // Spotify が配信確認済みの場合は検証済みの有効な Spotify URL を必須とする
    if (track.availability.spotify === 'available') {
      const link = track.links.spotify;
      if (!link) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['links', 'spotify'],
          message:
            'availability.spotify が "available" の場合、links.spotify は必須です。',
        });
      } else {
        if (!isValidSpotifyTrackUrl(link.url)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['links', 'spotify', 'url'],
            message:
              'links.spotify.url は有効な Spotify トラック URL (https://open.spotify.com/track/...) である必要があります。',
          });
        }
        if (!link.verified) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['links', 'spotify', 'verified'],
            message:
              'availability.spotify が "available" の場合、links.spotify.verified は true である必要があります。',
          });
        }
      }
    } else if (track.links.spotify && !isValidSpotifyTrackUrl(track.links.spotify.url)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['links', 'spotify', 'url'],
        message: 'links.spotify.url の形式が不正です。',
      });
    }

    // YouTube Music が配信確認済みの場合は検証済みの有効な YouTube Music URL を必須とする
    if (track.availability.youtubeMusic === 'available') {
      const link = track.links.youtubeMusic;
      if (!link) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['links', 'youtubeMusic'],
          message:
            'availability.youtubeMusic が "available" の場合、links.youtubeMusic は必須です。',
        });
      } else {
        if (!isValidYouTubeMusicUrl(link.url)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['links', 'youtubeMusic', 'url'],
            message:
              'links.youtubeMusic.url は有効な YouTube Music URL (https://music.youtube.com/watch?v=...) である必要があります。',
          });
        }
        if (!link.verified) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['links', 'youtubeMusic', 'verified'],
            message:
              'availability.youtubeMusic が "available" の場合、links.youtubeMusic.verified は true である必要があります。',
          });
        }
      }
    } else if (
      track.links.youtubeMusic &&
      !isValidYouTubeMusicUrl(track.links.youtubeMusic.url)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['links', 'youtubeMusic', 'url'],
        message: 'links.youtubeMusic.url の形式が不正です。',
      });
    }
  });

export const trackDatabaseSchema = z
  .object({
    version: z.number().int().positive(),
    generatedAt: z.string().datetime(),
    tracks: z.array(trackRecordSchema),
  })
  .superRefine((db, ctx) => {
    // 楽曲 ID の重複を検出して拒否する
    const seenIds = new Set<string>();
    db.tracks.forEach((track, index) => {
      if (seenIds.has(track.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['tracks', index, 'id'],
          message: `楽曲 ID "${track.id}" が重複しています。`,
        });
      }
      seenIds.add(track.id);
    });
  });

/** 任意の入力データを TrackDatabase スキーマで厳密に検証して返す */
export function validateTrackDatabase(input: unknown): TrackDatabase {
  return trackDatabaseSchema.parse(input);
}

/** ビルド済み JSON の gzip 圧縮後サイズが上限予算内に収まることを検証する */
export function assertGzipBudget(
  json: string,
  maxBytes: number = DEFAULT_MAX_GZIP_BYTES,
): { gzipBytes: number } {
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new RangeError(
      `maxBytes は正の数で指定してください（指定値: ${maxBytes}）`,
    );
  }

  const gzipBytes = gzipSync(Buffer.from(json, 'utf8')).byteLength;
  if (gzipBytes > maxBytes) {
    throw new Error(
      `Track database exceeds gzip size budget: ${gzipBytes} bytes > ${maxBytes} bytes`,
    );
  }

  return { gzipBytes };
}
