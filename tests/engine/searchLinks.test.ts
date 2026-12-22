import { describe, expect, it } from 'vitest';
import { buildFallbackSearchLinks } from '../../src/engine/searchLinks';

describe('buildFallbackSearchLinks', () => {
  it('test_builds_artist_then_title_query_by_default', () => {
    const links = buildFallbackSearchLinks('Re-sublimity', 'KOTOKO');
    const expectedQuery = encodeURIComponent('KOTOKO Re-sublimity');

    expect(links).toEqual({
      youtube: `https://www.youtube.com/results?search_query=${expectedQuery}`,
      youtubeMusic: `https://music.youtube.com/search?q=${expectedQuery}`,
      spotify: `https://open.spotify.com/search/${expectedQuery}`,
    });
  });

  it('test_builds_title_only_query_when_include_artist_is_false_or_missing', () => {
    const expectedQuery = encodeURIComponent('Re-sublimity');

    expect(
      buildFallbackSearchLinks('Re-sublimity', 'KOTOKO', {
        includeArtist: false,
      }),
    ).toEqual({
      youtube: `https://www.youtube.com/results?search_query=${expectedQuery}`,
      youtubeMusic: `https://music.youtube.com/search?q=${expectedQuery}`,
      spotify: `https://open.spotify.com/search/${expectedQuery}`,
    });

    expect(buildFallbackSearchLinks('Re-sublimity')).toEqual({
      youtube: `https://www.youtube.com/results?search_query=${expectedQuery}`,
      youtubeMusic: `https://music.youtube.com/search?q=${expectedQuery}`,
      spotify: `https://open.spotify.com/search/${expectedQuery}`,
    });

    expect(buildFallbackSearchLinks('Re-sublimity', '   ')).toEqual({
      youtube: `https://www.youtube.com/results?search_query=${expectedQuery}`,
      youtubeMusic: `https://music.youtube.com/search?q=${expectedQuery}`,
      spotify: `https://open.spotify.com/search/${expectedQuery}`,
    });
  });

  it('test_avoids_duplicating_artist_when_already_contained_in_title', () => {
    const alreadyPrefixed = buildFallbackSearchLinks(
      'KOTOKO - Re-sublimity',
      'KOTOKO',
    );
    expect(alreadyPrefixed.youtube).toBe(
      `https://www.youtube.com/results?search_query=${encodeURIComponent('KOTOKO - Re-sublimity')}`,
    );

    const caseInsensitive = buildFallbackSearchLinks(
      'Re-sublimity (kotoko)',
      'KOTOKO',
    );
    expect(caseInsensitive.youtubeMusic).toBe(
      `https://music.youtube.com/search?q=${encodeURIComponent('Re-sublimity (kotoko)')}`,
    );
    expect(caseInsensitive.spotify).toBe(
      `https://open.spotify.com/search/${encodeURIComponent('Re-sublimity (kotoko)')}`,
    );
  });
});
