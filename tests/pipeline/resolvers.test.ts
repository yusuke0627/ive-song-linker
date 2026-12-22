import { describe, expect, it } from 'vitest';
import {
  resolveSpotifyTrack,
  scoreStreamingCandidate,
} from '../../scripts/pipeline/resolvers/spotify';
import { resolveYtMusicTrack } from '../../scripts/pipeline/resolvers/ytmusic';
import type { RawTrackCandidate, StreamingCandidate } from '../../scripts/pipeline/types';

const shootingStarTrack: RawTrackCandidate = {
  id: 'ive-kotoko-shooting-star',
  title: 'Shooting Star',
  titleNorm: 'shooting star',
  artists: ['KOTOKO'],
  artistRomaji: ['KOTOKO'],
  versionType: 'original',
  source: 'seed',
};

const hishokuTrack: RawTrackCandidate = {
  id: 'ive-kawada-hishoku-no-sora',
  title: '緋色の空',
  titleNorm: '緋色の空',
  titleRomaji: 'hishoku no sora',
  artists: ['川田まみ'],
  artistRomaji: ['Mami Kawada'],
  versionType: 'original',
  source: 'seed',
};

describe('streaming resolvers（厳格な誤リンク防止ゲート: Review Focus #3）', () => {
  it('test_accepts_exact_artist_and_title_match', async () => {
    const spotifyCandidate: StreamingCandidate = {
      platform: 'spotify',
      id: '3ShootingStarExact0001',
      url: 'https://open.spotify.com/track/3ShootingStarExact0001',
      title: 'Shooting Star',
      artists: ['KOTOKO'],
    };

    const scoreResult = scoreStreamingCandidate(shootingStarTrack, spotifyCandidate);
    expect(scoreResult.accepted).toBe(true);
    expect(scoreResult.score).toBeGreaterThanOrEqual(0.85);

    const spotifyRes = await resolveSpotifyTrack(shootingStarTrack, {
      searchFn: async () => [spotifyCandidate],
    });
    expect(spotifyRes.status).toBe('available');
    expect(spotifyRes.link).toEqual({
      url: 'https://open.spotify.com/track/3ShootingStarExact0001',
      id: '3ShootingStarExact0001',
      verified: true,
    });

    const ytCandidate: StreamingCandidate = {
      platform: 'youtubeMusic',
      id: 'ShootStrExact01',
      url: 'https://music.youtube.com/watch?v=ShootStrExact01',
      title: 'Shooting Star',
      artists: ['KOTOKO'],
      channelName: 'KOTOKO - Topic',
      isTopicChannel: true,
      resultType: 'song',
    };
    const ytRes = await resolveYtMusicTrack(shootingStarTrack, {
      searchRunner: async () => [ytCandidate],
    });
    expect(ytRes.status).toBe('available');
    expect(ytRes.link).toEqual({
      url: 'https://music.youtube.com/watch?v=ShootStrExact01',
      id: 'ShootStrExact01',
      verified: true,
    });
  });

  it('test_rejects_wrong_artist_same_title', async () => {
    // 同名タイトルだが別アーティストの曲は厳格に却下し、unverified かつ link なしにする
    const wrongArtistSpotify: StreamingCandidate[] = [
      {
        platform: 'spotify',
        id: '9WrongArtistTrack00001',
        url: 'https://open.spotify.com/track/9WrongArtistTrack00001',
        title: 'Shooting Star',
        artists: ['Owl City'],
      },
      {
        platform: 'spotify',
        id: '9WrongArtistTrack00002',
        url: 'https://open.spotify.com/track/9WrongArtistTrack00002',
        title: 'Shooting Star',
        artists: ['HOME MADE 家族'],
      },
    ];

    const scoreResult = scoreStreamingCandidate(shootingStarTrack, wrongArtistSpotify[0]!);
    expect(scoreResult.accepted).toBe(false);

    const spotifyRes = await resolveSpotifyTrack(shootingStarTrack, {
      searchFn: async () => wrongArtistSpotify,
    });
    expect(spotifyRes.status).toBe('unverified');
    expect(spotifyRes.status).not.toBe('unreleased');
    expect(spotifyRes.link).toBeUndefined();

    const wrongArtistYt: StreamingCandidate[] = [
      {
        platform: 'youtubeMusic',
        id: 'WrongArtYT01',
        url: 'https://music.youtube.com/watch?v=WrongArtYT01',
        title: 'Shooting Star',
        artists: ['Owl City'],
        channelName: 'Owl City - Topic',
        isTopicChannel: true,
        resultType: 'song',
      },
    ];
    const ytRes = await resolveYtMusicTrack(shootingStarTrack, {
      searchRunner: async () => wrongArtistYt,
    });
    expect(ytRes.status).toBe('unverified');
    expect(ytRes.status).not.toBe('unreleased');
    expect(ytRes.link).toBeUndefined();
  });

  it('test_prefers_topic_or_official_channel_on_ytmusic', async () => {
    const candidates: StreamingCandidate[] = [
      {
        platform: 'youtubeMusic',
        id: 'FanReupload01',
        url: 'https://music.youtube.com/watch?v=FanReupload01',
        title: 'Shooting Star',
        artists: ['KOTOKO'],
        channelName: 'AnimeFan Reupload Channel',
        isTopicChannel: false,
        isOfficialArtistChannel: false,
        resultType: 'video',
      },
      {
        platform: 'youtubeMusic',
        id: 'TopicOfficial01',
        url: 'https://music.youtube.com/watch?v=TopicOfficial01',
        title: 'Shooting Star',
        artists: ['KOTOKO'],
        channelName: 'KOTOKO - Topic',
        isTopicChannel: true,
        resultType: 'song',
      },
    ];

    const res = await resolveYtMusicTrack(shootingStarTrack, {
      searchRunner: async () => candidates,
    });
    expect(res.status).toBe('available');
    expect(res.link?.id).toBe('TopicOfficial01');
    expect(res.link?.url).toBe('https://music.youtube.com/watch?v=TopicOfficial01');

    // ファンによる非公式転載動画のみの場合は unverified に倒す
    const fanOnlyRes = await resolveYtMusicTrack(shootingStarTrack, {
      searchRunner: async () => [candidates[0]!],
    });
    expect(fanOnlyRes.status).toBe('unverified');
    expect(fanOnlyRes.link).toBeUndefined();
  });

  it('test_matches_japanese_and_romaji_artist_equivalents', async () => {
    const candidate: StreamingCandidate = {
      platform: 'spotify',
      id: '4HishokuNoSoraLive0001',
      url: 'https://open.spotify.com/track/4HishokuNoSoraLive0001',
      title: '緋色の空',
      artists: ['Mami Kawada'],
    };

    const res = await resolveSpotifyTrack(hishokuTrack, {
      searchFn: async () => [candidate],
    });
    expect(res.status).toBe('available');
    expect(res.link?.id).toBe('4HishokuNoSoraLive0001');
  });

  it('test_rejects_instrumental_candidates_for_original_vocal_track', () => {
    const instCandidate: StreamingCandidate = {
      platform: 'spotify',
      id: '7InstVersion0000000001',
      url: 'https://open.spotify.com/track/7InstVersion0000000001',
      title: 'Shooting Star -instrumental-',
      artists: ['KOTOKO'],
    };

    const scoreResult = scoreStreamingCandidate(shootingStarTrack, instCandidate);
    expect(scoreResult.accepted).toBe(false);
  });

  it('test_spotify_queries_market_jp_first_then_falls_back_to_global', async () => {
    const marketsQueried: Array<string | undefined> = [];
    const res = await resolveSpotifyTrack(shootingStarTrack, {
      searchFn: async (_query, market) => {
        marketsQueried.push(market);
        if (market === 'JP') {
          return [];
        }
        return [
          {
            platform: 'spotify',
            id: '5GlobalFallback000001',
            url: 'https://open.spotify.com/track/5GlobalFallback000001',
            title: 'Shooting Star',
            artists: ['KOTOKO'],
          },
        ];
      },
    });

    expect(marketsQueried).toEqual(['JP', undefined]);
    expect(res.status).toBe('available');
    expect(res.link?.id).toBe('5GlobalFallback000001');
  });
});
