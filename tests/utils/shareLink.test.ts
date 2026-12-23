import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildShareUrl,
  exceedsXUrlLimit,
  isShareSupported,
  readShareHash,
} from '../../src/utils/shareLink';

const BASE_URL = 'https://example.com/ive-song-linker/';

/** テスト用: 任意のバイト列を deflate-raw 圧縮して base64url（パディングなし）へ変換する */
async function deflateRawToBase64Url(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const stream = new CompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  void writer.write(bytes);
  void writer.close();
  const compressed = new Uint8Array(
    await new Response(stream.readable).arrayBuffer(),
  );
  let binary = '';
  for (let i = 0; i < compressed.length; i += 1) {
    binary += String.fromCharCode(compressed[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** テスト用: ASCII 文字列を UTF-8 バイト列へ変換する（TextEncoder を使わない独立実装） */
function asciiBytes(text: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    bytes[i] = text.charCodeAt(i);
  }
  return bytes;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('shareLink', () => {
  it('test_round_trips_japanese_text_with_emoji_and_newlines_via_fragment', async () => {
    const text =
      '・Re-sublimity（イントロで鳥肌）\n- Shooting Star / KOTOKO 🎵\n「緋色の空」と Red fraction も最高！ #KOTOKO';

    const url = await buildShareUrl(text, BASE_URL);

    expect(url).toMatch(
      /^https:\/\/example\.com\/ive-song-linker\/#s=1\.[A-Za-z0-9_-]+$/,
    );
    await expect(readShareHash(new URL(url).hash)).resolves.toEqual({
      kind: 'ok',
      text,
    });
  });

  it('test_replaces_existing_fragment_and_keeps_query_string', async () => {
    const url = await buildShareUrl(
      'Re-sublimity',
      'https://example.com/app/?lang=ja#s=1.stalePayload',
    );

    expect(url.startsWith('https://example.com/app/?lang=ja#s=1.')).toBe(true);
    expect(url.split('#')).toHaveLength(2);
    expect(url).not.toContain('stalePayload');
  });

  it('test_compresses_repetitive_text_far_below_raw_length', async () => {
    // 5,000 文字の繰り返しテキスト（非圧縮なら URL エンコードで数万文字になる）
    const url = await buildShareUrl('リサブリ\n'.repeat(1_000), BASE_URL);

    expect(url.length).toBeLessThan(500);
  });

  it('test_truncates_shared_text_to_first_50000_chars', async () => {
    const head = 'あ'.repeat(50_000);

    const url = await buildShareUrl(`${head}いいいいい`, BASE_URL);

    await expect(readShareHash(new URL(url).hash)).resolves.toEqual({
      kind: 'ok',
      text: head,
    });
  });

  it.each(['', '#', '#foo', '#other=1', '#S=1.abc'])(
    'test_returns_none_for_non_share_fragment %j',
    async (hash) => {
      await expect(readShareHash(hash)).resolves.toEqual({ kind: 'none' });
    },
  );

  it('test_rejects_malformed_share_fragments_as_invalid', async () => {
    const validUrl = await buildShareUrl('Shooting Star / KOTOKO', BASE_URL);
    const validPayload = new URL(validUrl).hash.replace('#s=1.', '');
    const halfPayload = validPayload.slice(0, Math.floor(validPayload.length / 2));

    const malformedHashes = [
      '#s=',
      '#s=1',
      '#s=1.',
      '#s=1.@@@@',
      `#s=2.${validPayload}`,
      `#s=1${validPayload}`,
      // BTYPE=11（予約済み）の不正な deflate ブロック
      '#s=1.____',
      // 途中で切れた圧縮データ
      `#s=1.${halfPayload}`,
    ];

    for (const hash of malformedHashes) {
      await expect(readShareHash(hash), hash).resolves.toEqual({
        kind: 'invalid',
      });
    }
  });

  it('test_rejects_payload_that_decompresses_to_invalid_utf8', async () => {
    const payload = await deflateRawToBase64Url(new Uint8Array([0xff, 0xfe, 0x41]));

    await expect(readShareHash(`#s=1.${payload}`)).resolves.toEqual({
      kind: 'invalid',
    });
  });

  it('test_rejects_payload_that_decompresses_to_blank_text', async () => {
    const payload = await deflateRawToBase64Url(asciiBytes('  \n\t '));

    await expect(readShareHash(`#s=1.${payload}`)).resolves.toEqual({
      kind: 'invalid',
    });
  });

  it('test_accepts_decompressed_size_up_to_200000_bytes', async () => {
    const payload = await deflateRawToBase64Url(asciiBytes('a'.repeat(200_000)));

    const result = await readShareHash(`#s=1.${payload}`);

    expect(result.kind).toBe('ok');
    expect(result.kind === 'ok' && result.text.length).toBe(200_000);
  });

  it('test_rejects_decompression_bomb_over_200000_bytes', async () => {
    const payload = await deflateRawToBase64Url(asciiBytes('a'.repeat(200_001)));

    // 圧縮後は数百文字でも、展開後の上限超過で不正扱いになること
    expect(payload.length).toBeLessThan(1_000);
    await expect(readShareHash(`#s=1.${payload}`)).resolves.toEqual({
      kind: 'invalid',
    });
  });

  it('test_reports_unsupported_when_compression_streams_are_missing', async () => {
    const url = await buildShareUrl('Re-sublimity', BASE_URL);
    expect(isShareSupported()).toBe(true);

    vi.stubGlobal('CompressionStream', undefined);
    vi.stubGlobal('DecompressionStream', undefined);

    expect(isShareSupported()).toBe(false);
    await expect(readShareHash(new URL(url).hash)).resolves.toEqual({
      kind: 'unsupported',
    });
    await expect(readShareHash('#foo')).resolves.toEqual({ kind: 'none' });
  });

  it('test_flags_urls_longer_than_x_link_limit_of_4096_chars', () => {
    expect(exceedsXUrlLimit('x'.repeat(4_096))).toBe(false);
    expect(exceedsXUrlLimit('x'.repeat(4_097))).toBe(true);
  });
});
