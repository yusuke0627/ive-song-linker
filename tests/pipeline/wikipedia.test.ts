import { describe, expect, it } from 'vitest';
import { parseYtMusicInnerTubeResponse } from '../../scripts/pipeline/resolvers/ytmusic';
import {
  cleanWikiText,
  parseTieUpDescription,
  parseWikiTable,
  parseWikipediaAlbumPage,
  parseWikipediaArtistPage,
} from '../../scripts/pipeline/sources/wikipedia';

describe('Wikipedia CC-BY-SA パーサ & YouTube Music InnerTube パーサ', () => {
  it('test_parses_wikitable_with_rowspan_and_tieup_descriptions', () => {
    const table = [
      '{| class="wikitable"',
      '! 曲名 !! タイアップ !! 時期',
      '|-',
      '| LOVE A RIDDLE',
      '| rowspan="2"| テレビアニメ『[[おねがい☆ティーチャー]]』イメージソング',
      '| rowspan="2"| 2001年',
      '|-',
      '| I can\'t get over your best smile',
      '|-',
      '| さくらんぼキッス 〜爆発だも〜ん〜 || PCゲーム『[[カラフルキッス 〜12コの胸キュン!〜]]』オープニングテーマ || 2003年',
      '|}',
    ].join('\n');

    const rows = parseWikiTable(table);
    expect(rows).toHaveLength(4);
    expect(cleanWikiText(rows[1]![0]!)).toBe('LOVE A RIDDLE');
    expect(cleanWikiText(rows[2]![0]!)).toBe("I can't get over your best smile");
    expect(cleanWikiText(rows[2]![1]!)).toContain('おねがい☆ティーチャー');

    const animeTieUp = parseTieUpDescription(rows[1]![1]!);
    expect(animeTieUp).toEqual({
      title: 'おねがい☆ティーチャー',
      category: 'anime',
      role: 'イメージソング',
      isR18: false,
    });

    const pcGameTieUp = parseTieUpDescription(rows[3]![1]!);
    expect(pcGameTieUp).toEqual({
      title: 'カラフルキッス 〜12コの胸キュン!〜',
      category: 'pc-game',
      role: 'OP',
      isR18: false,
    });

    const erogeTieUp = parseTieUpDescription(
      'アダルトゲーム『[[サンプル作品]]』エンディングテーマ',
    );
    expect(erogeTieUp).toEqual({
      title: 'サンプル作品',
      category: 'pc-game',
      role: 'ED',
      isR18: true,
    });
  });

  it('test_parses_compilation_album_and_excludes_instrumentals_and_dvd', () => {
    const wikitext = [
      '{{Infobox Album',
      '| Released = [[2003年]][[11月27日]]',
      '}}',
      '== 収録曲 ==',
      '=== CD TRACK ===',
      "# '''Overture'''",
      '#* 作編曲：[[中坪淳彦]]',
      "# '''[[さくらんぼキッス 〜爆発だも〜ん〜]]''' [4:27]",
      '#: 歌：[[KOTOKO]]',
      '#: 作詞：KOTOKO、作曲・編曲：[[C.G mix]]',
      "# '''Belvedia／[[SHIHO (ボーカリスト)|SHIHO]]'''",
      '#* 作詞：SAYUMI／作曲・編曲：[[高瀬一矢]]',
      "# '''鳥の詩 -Short Ver-／[[Lia]]'''",
      '#* 作曲：折戸伸治／編曲：高瀬一矢',
      '=== DVD TRACK ===',
      "# '''Short Circuit (Music Video)'''",
      '#: 歌：KOTOKO',
      '== タイアップ ==',
      '{| class="wikitable"',
      '! 曲名 !! タイアップ',
      '|-',
      '| さくらんぼキッス 〜爆発だも〜ん〜 || PCゲーム『カラフルキッス』オープニングテーマ',
      '|}',
    ].join('\n');

    const tracks = parseWikipediaAlbumPage(
      {
        pageTitle: 'SHORT CIRCUIT (アルバム)',
        albumTitle: 'SHORT CIRCUIT',
        defaultArtist: null,
        isIveProduced: true,
      },
      wikitext,
    );

    expect(tracks.map((t) => `${t.artists[0]} - ${t.title}`)).toEqual([
      'KOTOKO - さくらんぼキッス 〜爆発だも〜ん〜',
      'SHIHO - Belvedia',
    ]);
    expect(tracks[0]?.composers).toEqual(['C.G mix']);
    expect(tracks[0]?.albums).toEqual([{ title: 'SHORT CIRCUIT', year: 2003 }]);
    expect(tracks[0]?.tieUp?.title).toBe('カラフルキッス');
    expect(tracks[0]?.tieUp?.category).toBe('pc-game');
  });

  it('test_parses_artist_page_tieups_and_double_a_side_singles', () => {
    const wikitext = [
      '== ディスコグラフィ ==',
      '=== シングル ===',
      '{| class="wikitable"',
      '! 発売日 !! タイトル',
      '|-',
      '| 2007年5月9日 || 赤い涙／Beehive',
      '|}',
      '== タイアップ ==',
      '{| class="wikitable"',
      '! 楽曲 !! タイアップ',
      '|-',
      '| 緋色の空 || テレビアニメ『[[灼眼のシャナ]]』オープニングテーマ',
      '|}',
    ].join('\n');

    const tracks = parseWikipediaArtistPage(
      {
        pageTitle: '川田まみ',
        artist: '川田まみ',
        isIveProduced: true,
        includeSingles: true,
      },
      wikitext,
    );

    const titles = tracks.map((t) => t.title);
    expect(titles).toContain('緋色の空');
    expect(titles).toContain('赤い涙');
    expect(titles).toContain('Beehive');
  });

  it('test_parses_ytmusic_innertube_song_candidates', () => {
    const samplePayload = {
      contents: {
        tabbedSearchResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        musicShelfRenderer: {
                          contents: [
                            {
                              musicResponsiveListItemRenderer: {
                                playlistItemData: { videoId: 'Ilvf_rSgEh8' },
                                flexColumns: [
                                  {
                                    musicResponsiveListItemFlexColumnRenderer: {
                                      text: { runs: [{ text: 'Re-sublimity' }] },
                                    },
                                  },
                                  {
                                    musicResponsiveListItemFlexColumnRenderer: {
                                      text: {
                                        runs: [
                                          {
                                            text: 'KOTOKO',
                                            navigationEndpoint: {
                                              browseEndpoint: {
                                                browseEndpointContextSupportedConfigs: {
                                                  browseEndpointContextMusicConfig: {
                                                    pageType: 'MUSIC_PAGE_TYPE_ARTIST',
                                                  },
                                                },
                                              },
                                            },
                                          },
                                          { text: ' • ' },
                                          {
                                            text: 'Re-sublimity',
                                            navigationEndpoint: {
                                              browseEndpoint: {
                                                browseEndpointContextSupportedConfigs: {
                                                  browseEndpointContextMusicConfig: {
                                                    pageType: 'MUSIC_PAGE_TYPE_ALBUM',
                                                  },
                                                },
                                              },
                                            },
                                          },
                                          { text: ' • ' },
                                          { text: '5:20' },
                                        ],
                                      },
                                    },
                                  },
                                ],
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    };

    const candidates = parseYtMusicInnerTubeResponse(samplePayload);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toEqual({
      platform: 'youtubeMusic',
      id: 'Ilvf_rSgEh8',
      url: 'https://music.youtube.com/watch?v=Ilvf_rSgEh8',
      title: 'Re-sublimity',
      artists: ['KOTOKO'],
      album: 'Re-sublimity',
      durationMs: 320_000,
      resultType: 'song',
    });
  });
});
