# I've Song Linker

X (Twitter) などで話題になっている **KOTOKO さん・I've サウンド** のおすすめ楽曲紹介テキストを雑にコピペするだけで、事前構築した I've 全曲データベースから 1 曲ずつ自動仕分けし、**YouTube Music / Spotify の直リンク**（サブスク未配信曲は未配信バッジ＋収録CD／作品名＋YouTube検索リンク）へ誘導する静的 Web ツールです。

- 公開サイト (GitHub Pages): https://yusuke0627.github.io/ive-song-linker/

## 主な特徴

- **I've 制作ボーカル曲＋KOTOKO 全曲（I've 卒業後含む）の事前構築カタログ**: 日本語 Wikipedia（CC BY-SA 4.0）・MusicBrainz・VNDB API v2（R-18 判定）からオフラインで収集・正規化し、`public/data/tracks.json` に軽量同梱（gzip 500KB 以下）しています。
- **ブラウザ内ミリ秒仕分け**: 改行リスト・1行感想文・略称（`リサブリ` / `さくらんぼキッス` 等）・表記ゆれ・タイアップ作品名に対応。本番アプリは外部 API やバックエンドに一切依存しません。
- **誤リンク防止＆R-18 配慮**: 自動照合で確信度不足の曲は `unverified`（検索フォールバック）、確定未配信曲は `unreleased` として区別し、R-18 PCゲーム作品名はヘッダーのトグル（初期値 ON）を OFF にすることで一括で伏せ表示へ切り替えられます。

## 開発・テストコマンド

```bash
npm ci
npm run dev        # ローカル開発サーバー
npm run typecheck  # TypeScript 型チェック
npm test           # ユニット・仕分け・実カタログ検証テスト
npm run build      # 静的サイトビルド
```

## オフライン楽曲 DB の再ビルド

### オフライン・シードビルド（CI 安全）

```bash
npm run db:build -- --seed-only
```

### ライブ収集＋ローカル配信リンク照合

日本語 Wikipedia / MusicBrainz / VNDB API v2 からの収集と、API キー不要のローカル YouTube Music 照合を実行します（キャッシュは `.gitignore` 済みの `data/.cache/` に保存されます）。

```bash
npm run db:build -- --live
```

### Spotify 直リンク照合をローカルで追加実行する手順

Spotify Web API の認証情報（`SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET`）をローカル環境変数に設定して実行すると、`market=JP` 優先＋厳格照合で Spotify 直リンクを自動解決します（未設定時は `unverified` のまま安全に保持されます）。

```bash
export SPOTIFY_CLIENT_ID="your_client_id" SPOTIFY_CLIENT_SECRET="your_client_secret"
npm run db:build -- --live
```

## ドキュメント

- 設計書: [docs/superpowers/specs/2026-12-22-ive-song-linker-design.md](docs/superpowers/specs/2026-12-22-ive-song-linker-design.md)
- 実装計画: [docs/superpowers/plans/2026-12-22-ive-song-linker.md](docs/superpowers/plans/2026-12-22-ive-song-linker.md)

## データ出典・ライセンス

楽曲メタデータの一部は [Wikipedia 日本語版](https://ja.wikipedia.org/)（[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)）、[MusicBrainz](https://musicbrainz.org/)、[VNDB](https://vndb.org/) の公開 API からオフラインで収集しています。
