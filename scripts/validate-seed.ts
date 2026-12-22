import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertGzipBudget,
  DEFAULT_MAX_GZIP_BYTES,
  validateTrackDatabase,
} from '../src/schema/trackSchema';

// Issue #2 で本格的なオフラインビルドパイプラインを導入するまでのシードデータ検証スクリプト
const seedPath = resolve(process.cwd(), 'data/seed-tracks.json');
const rawJson = readFileSync(seedPath, 'utf8');
const db = validateTrackDatabase(JSON.parse(rawJson));
const { gzipBytes } = assertGzipBudget(rawJson, DEFAULT_MAX_GZIP_BYTES);

console.log(
  `シード楽曲DBの検証に成功しました: ${db.tracks.length} 曲 (gzip: ${gzipBytes} / ${DEFAULT_MAX_GZIP_BYTES} bytes)`,
);
