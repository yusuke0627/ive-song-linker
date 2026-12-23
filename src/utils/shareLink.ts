/**
 * 貼り付けテキストを URL フラグメントへ埋め込む共有パーマリンクのエンコード／デコード
 *
 * - 形式: `#s=1.<payload>`（`s` = share、`1` = 形式バージョン）
 * - payload: UTF-8 テキストをネイティブ `CompressionStream('deflate-raw')` で圧縮し、
 *   パディングなし base64url で表現する（依存ライブラリなし）
 * - フラグメントはサーバーへ送信されないため、投稿テキストがホスティング側のログに残らない
 */

import { MAX_INPUT_CHARS } from '../engine/matcher';

/** 共有テキストを格納するフラグメント内のキー */
const SHARE_HASH_KEY = 's';

/** 現行の共有フォーマットバージョン */
const SHARE_FORMAT_VERSION = '1';

/** 展開後サイズの上限（50,000 文字 × UTF-8 最大 4 バイト。解凍爆弾対策） */
export const MAX_SHARE_DECOMPRESSED_BYTES = 200_000;

/** X (Twitter) が 1 つのリンクとして認識できる URL 長の上限 */
export const X_MAX_URL_LENGTH = 4_096;

/** パディングなし base64url の文字集合 */
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

/** 共有フラグメントの読み取り結果 */
export type ShareHashResult =
  | { kind: 'none' }
  | { kind: 'ok'; text: string }
  | { kind: 'invalid' }
  | { kind: 'unsupported' };

const INVALID: ShareHashResult = { kind: 'invalid' };

/** このブラウザで共有リンクの作成・展開（CompressionStream / DecompressionStream）が使えるか */
export function isShareSupported(): boolean {
  return (
    typeof globalThis.CompressionStream === 'function' &&
    typeof globalThis.DecompressionStream === 'function'
  );
}

/** フラグメント文字列から共有キーの値を取り出す（共有キーがなければ null） */
function getShareParam(hash: string): string | null {
  const fragment = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!fragment) {
    return null;
  }
  return new URLSearchParams(fragment).get(SHARE_HASH_KEY);
}

/** フラグメントが共有リンク形式（`s` キーを含む）かどうか */
export function hasShareHash(hash: string): boolean {
  return getShareParam(hash) !== null;
}

/** バイト列をパディングなし base64url 文字列へ変換する */
function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** パディングなし base64url 文字列をバイト列へ戻す（不正な形式なら null） */
function fromBase64Url(payload: string): Uint8Array<ArrayBuffer> | null {
  if (!BASE64URL_PATTERN.test(payload) || payload.length % 4 === 1) {
    return null;
  }
  const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/**
 * 圧縮／展開ストリームへバイト列を流し込み、出力を最大 maxBytes まで収集する。
 * 上限を超えた時点で読み取りを打ち切って null を返す。壊れたデータでは例外を送出する。
 */
async function transformBytes(
  stream: CompressionStream | DecompressionStream,
  input: Uint8Array<ArrayBuffer>,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const writer = stream.writable.getWriter();
  // 背圧でデッドロックしないよう、書き込みは待たずに読み取りと並行させる
  writer
    .write(input)
    .then(() => writer.close())
    .catch(() => {
      // 書き込み側のエラーは読み取り側の reject として検出する
    });

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }

  const output = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

/**
 * 入力テキスト（先頭 50,000 文字まで）を圧縮し、baseUrl のフラグメントへ埋め込んだ共有 URL を生成する。
 * baseUrl の既存フラグメントは置き換え、パス・クエリはそのまま保持する。
 */
export async function buildShareUrl(
  text: string,
  baseUrl: string,
): Promise<string> {
  const capped =
    text.length > MAX_INPUT_CHARS ? text.slice(0, MAX_INPUT_CHARS) : text;
  const compressed = await transformBytes(
    new CompressionStream('deflate-raw'),
    new TextEncoder().encode(capped),
    Number.POSITIVE_INFINITY,
  );
  if (!compressed) {
    throw new Error('Failed to compress share text');
  }

  const url = new URL(baseUrl);
  url.hash = `${SHARE_HASH_KEY}=${SHARE_FORMAT_VERSION}.${toBase64Url(compressed)}`;
  return url.toString();
}

/**
 * URL フラグメントから共有テキストを復元する。
 * - 共有キーがない: `none`
 * - 展開 API 非対応ブラウザ: `unsupported`
 * - 形式不正・未知バージョン・壊れた圧縮データ・不正な UTF-8・空テキスト・展開後サイズ超過: `invalid`
 */
export async function readShareHash(hash: string): Promise<ShareHashResult> {
  const value = getShareParam(hash);
  if (value === null) {
    return { kind: 'none' };
  }
  if (!isShareSupported()) {
    return { kind: 'unsupported' };
  }

  const separatorIndex = value.indexOf('.');
  if (
    separatorIndex < 0 ||
    value.slice(0, separatorIndex) !== SHARE_FORMAT_VERSION
  ) {
    return INVALID;
  }

  const compressed = fromBase64Url(value.slice(separatorIndex + 1));
  if (!compressed) {
    return INVALID;
  }

  try {
    const decompressed = await transformBytes(
      new DecompressionStream('deflate-raw'),
      compressed,
      MAX_SHARE_DECOMPRESSED_BYTES,
    );
    if (!decompressed) {
      return INVALID;
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(decompressed);
    if (!text.trim()) {
      return INVALID;
    }
    return { kind: 'ok', text };
  } catch {
    return INVALID;
  }
}

/** URL が X でリンクとして認識される長さ（4,096 文字）を超えているか */
export function exceedsXUrlLimit(url: string): boolean {
  return url.length > X_MAX_URL_LENGTH;
}
