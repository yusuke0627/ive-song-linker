# I've Song Linker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a zero-cost, multilingual (JA/EN) static web app and offline catalog pipeline that parses messy multi-song pastes (5–6+ tracks from X/Twitter posts) against a prebuilt I've Sound + full KOTOKO vocal track database and links each song directly to YouTube Music and Spotify (or clearly marks unreleased/unverified tracks with album/tie-up info and safe search links).

**Architecture:** An offline Node.js/TypeScript data pipeline ingests I've vocalists and KOTOKO discographies from open-licensed APIs (MusicBrainz, Wikidata, VNDB v2, Japanese Wikipedia), resolves streaming links locally via official Spotify Web API and local-only YouTube Music matching with strict anti-false-positive thresholds, applies `data/overrides.json`, and compiles a compact static JSON database (`<= 500KB` gzipped). The browser-only Vite + React + TypeScript frontend bundles this JSON and runs a deterministic normalization + multi-song segmentation + dictionary/fuzzy matching engine client-side with zero backend calls.

**Tech Stack:** TypeScript, Vite, React 19, Tailwind CSS, Vitest, React Testing Library, Zod, Node.js (offline pipeline scripts), GitHub Actions (GitHub Pages deploy).

**Spec:** `docs/superpowers/specs/2026-12-22-ive-song-linker-design.md`

## Global Constraints

- Complete static site with zero backend/runtime API costs; deployable to GitHub Pages / Cloudflare Pages.
- Client-bundled track database JSON must be `<= 500KB` gzipped.
- Scope boundary: all I've-produced vocal tracks plus all KOTOKO vocal tracks (including post-I've era); exclude instrumentals/BGM, game-size-only cuts, live recordings, non-I've covers, and I've creators' works for external non-I've vocalists.
- No production or CI calls to external music/streaming APIs; Odesli (`song.link`) is forbidden.
- External metadata sources limited to open/policy-compliant APIs (MusicBrainz, Wikidata, VNDB API v2, Japanese Wikipedia API with CC-BY-SA attribution in footer); no ToS-grey scraping.
- Three-state availability per streaming platform: `"available"` (verified direct link), `"unreleased"` (confirmed unavailable on streaming; display badge + album/tie-up + YouTube search link), `"unverified"` (low-confidence auto-match; display unverified badge + YouTube Music / Spotify search links). Never emit low-confidence direct links.
- R-18 PC game tie-up titles (`tieUp.isR18 === true`) are masked by default and revealed on card tap or global toggle; built-in sample demo inputs contain all-ages tracks only.
- UI supports automatic JA/EN language detection with manual toggle; search input accepts Japanese, English, and romaji regardless of UI language.
- GitHub Issue-driven workflow: Issues, PRs, and code comments in Japanese; commit messages in English.

## Review Focus

1. **Short-title false positives in prose**: Short titles (normalized length `<= 4`, e.g., `a`, `no`, `Wing`, `days`) appearing inside normal Japanese/English commentary must not match unless standalone on a line, explicitly quoted, or paired with an artist hint (pinned in Task 3).
2. **Duplicate & overlapping mention collapse**: Mentioning the same track twice via title and alias (`Re-sublimity` + `リサブリ`) or a longer title containing a shorter title must yield one deduplicated card without overlapping substring ghost matches (pinned in Task 3).
3. **Strict anti-false-positive link discipline**: Automated Spotify/YT Music matches with mismatched artists or low title similarity must resolve to `"unverified"` with no direct URL, never `"available"` and never falsely `"unreleased"` (pinned in Task 2).
4. **R-18 tie-up default masking & demo safety**: `isR18: true` tie-up titles must never appear in plain text on initial render before explicit reveal, and built-in sample demos must never include `isR18: true` tracks (pinned in Task 4).
5. **Large/malformed paste resilience**: Empty whitespace, URL/hashtag-only text, emoji-only text, or a 10,000-character paste must complete in `< 200ms` without crashing or freezing (pinned in Task 3).

---

## File Structure

- `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`: Project build/test configuration and pipeline npm scripts.
- `src/types/track.ts`: Core TypeScript domain types (`AvailabilityState`, `TieUpInfo`, `AlbumInfo`, `TrackLinks`, `TrackRecord`, `TrackDatabase`).
- `src/schema/trackSchema.ts`: Zod runtime validation schema and gzip-budget helper for compiled database JSON.
- `data/overrides.json`: Human-maintained manual overrides (aliases, confirmed direct links, confirmed `unreleased` flags, manual tracks).
- `data/seed-tracks.json`: Curated seed catalog fixture (including classic KOTOKO/I've streamed, unreleased, unverified, R-18, short-title, and remix tracks) for immediate deterministic testing and dev preview.
- `scripts/pipeline/types.ts`: Raw ingested record and resolver match interfaces.
- `scripts/pipeline/cache.ts`: File-backed HTTP/query cache (`data/.cache/`) with rate-limit throttling.
- `scripts/pipeline/sources/musicbrainz.ts`: MusicBrainz API collector for I've vocalists + KOTOKO discography with inclusion-boundary filters.
- `scripts/pipeline/sources/metadata.ts`: Wikidata, VNDB API v2 (`isR18` + game tie-up), and Japanese Wikipedia API metadata enricher.
- `scripts/pipeline/resolvers/spotify.ts`: Official Spotify Web API (`market=JP` + fallback) strict track matcher.
- `scripts/pipeline/resolvers/ytmusic.ts`: Local-only YouTube Music track matcher adapter with strict artist/title scoring.
- `scripts/pipeline/merge.ts`: Deterministic source merger, version deduplicator (`original` priority + `parentId`), and `overrides.json` applier.
- `scripts/pipeline/buildDb.ts`: CLI entrypoint compiling `public/data/tracks.json` and asserting Zod validity and `<= 500KB` gzipped size.
- `src/engine/normalize.ts`: NFKC normalization, kana/romaji normalization, bullet/URL/mention/hashtag stripping.
- `src/engine/segment.ts`: Multi-song extraction (delimiter/quote splitting + dictionary longest-match span scanner).
- `src/engine/matcher.ts`: Scored track matching, artist co-occurrence boost, short-title guard, deduplication, version grouping, and unmatched fragment filtering.
- `src/engine/searchLinks.ts`: Safe fallback search URL builders for YouTube, YouTube Music, and Spotify.
- `src/i18n/messages.ts`: JA/EN translations and browser-locale detector.
- `src/data/samples.ts`: All-ages-only JA/EN demo paste presets.
- `src/components/PasteInput.tsx`: Textarea, 1-tap clipboard paste, sample demo triggers, and clear button.
- `src/components/TrackCard.tsx`: Result card with streaming buttons, `unreleased`/`unverified` badges, R-18 masked tie-up reveal, matched snippet, and collapsible alternatives.
- `src/components/UnmatchedSection.tsx`: Unmatched text fragments with safe YouTube search fallback.
- `src/App.tsx`: Single-screen layout, language toggle, global R-18 reveal toggle, and CC-BY-SA attribution footer.
- `.github/workflows/deploy.yml`: CI test + static build + GitHub Pages deploy workflow.

---

### Task 1: Project Scaffold, Track Schema & Size Budget (Issue #1)

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `index.html`, `src/main.tsx`, `src/index.css`
- Create: `src/types/track.ts`, `src/schema/trackSchema.ts`
- Create: `data/overrides.json`, `data/seed-tracks.json`
- Test: `tests/schema/trackSchema.test.ts`

**Interfaces:**
- Consumes: none
- Produces:
  - `AvailabilityState = 'available' | 'unreleased' | 'unverified'`
  - `TrackRecord`, `TrackDatabase` from `src/types/track.ts`
  - `validateTrackDatabase(input: unknown): TrackDatabase` and `assertGzipBudget(json: string, maxBytes?: number): { gzipBytes: number }` from `src/schema/trackSchema.ts`

- [ ] **Step 1: Initialize Vite + React + TypeScript + Tailwind + Vitest + Zod scaffold**

Create `package.json` (with scripts `dev`, `build`, `test`, `typecheck`, `db:build`), `tsconfig.json` (strict mode), `vite.config.ts`, `vitest.config.ts` (jsdom environment for UI tests), `index.html`, `src/main.tsx`, `src/index.css`.

- [ ] **Step 2: Write the failing schema & budget tests**

Create `tests/schema/trackSchema.test.ts`:
- `test_validates_complete_track_database`: asserts `validateTrackDatabase` accepts valid `TrackRecord` with `availability: { spotify: 'available', youtubeMusic: 'unreleased' }`, `tieUp.isR18: true`, and `versionType: 'original'`.
- `test_rejects_available_platform_without_verified_url`: asserts `validateTrackDatabase` throws if `availability.spotify === 'available'` while `links.spotify` is missing or invalid URL.
- `test_rejects_invalid_availability_state`: asserts unknown status strings fail validation.
- `test_assertGzipBudget_enforces_500kb_limit`: asserts `assertGzipBudget(smallJson, 512000)` returns `{ gzipBytes }` `<= 512000` and throws when gzipped bytes exceed `maxBytes`.

- [ ] **Step 3: Run tests to verify failure**

Run: `npm test -- tests/schema/trackSchema.test.ts`
Expected: FAIL because `src/schema/trackSchema.ts` does not exist.

- [ ] **Step 4: Implement `src/types/track.ts`, `src/schema/trackSchema.ts`, `data/overrides.json`, and `data/seed-tracks.json`**

Define exact types matching Spec Section 5.3 (`id`, `title`, `titleNorm`, `titleKana`, `titleRomaji`, `aliases`, `artists`, `artistRomaji`, `composers`, `arrangers`, `tieUp` with `isR18`, `albums`, `versionType`, `parentId`, `availability` per platform, `links`). Seed `data/seed-tracks.json` with representative I've/KOTOKO tracks (streamed, unreleased PC game with `isR18: true`, unverified, short title, remix variant, post-I've KOTOKO track).

- [ ] **Step 5: Run tests and typecheck**

Run: `npm test -- tests/schema/trackSchema.test.ts && npm run typecheck`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json tsconfig.json vite.config.ts vitest.config.ts index.html src/ data/ tests/schema/trackSchema.test.ts
git commit -m "feat: initialize project scaffold and track database schema"
```

---

### Task 2: Offline Catalog Ingestion & Streaming Link Resolution Pipeline (Issue #2)

**Files:**
- Create: `scripts/pipeline/types.ts`, `scripts/pipeline/cache.ts`
- Create: `scripts/pipeline/sources/musicbrainz.ts`, `scripts/pipeline/sources/metadata.ts`
- Create: `scripts/pipeline/resolvers/spotify.ts`, `scripts/pipeline/resolvers/ytmusic.ts`
- Create: `scripts/pipeline/merge.ts`, `scripts/pipeline/buildDb.ts`
- Test: `tests/pipeline/inclusion.test.ts`, `tests/pipeline/resolvers.test.ts`, `tests/pipeline/merge.test.ts`

**Interfaces:**
- Consumes: `TrackRecord`, `TrackDatabase`, `validateTrackDatabase`, `assertGzipBudget` from Task 1
- Produces:
  - `shouldIncludeRawTrack(raw: RawTrackCandidate): boolean` in `scripts/pipeline/sources/musicbrainz.ts`
  - `scoreStreamingCandidate(track: RawTrackCandidate, candidate: StreamingCandidate): { accepted: boolean; score: number }` in `scripts/pipeline/resolvers/spotify.ts`
  - `resolveSpotifyTrack(...)` and `resolveYtMusicTrack(...)` returning `{ status: 'available' | 'unverified'; link?: PlatformLink }`
  - `mergeCatalog(rawTracks, overrides): TrackDatabase` in `scripts/pipeline/merge.ts`
  - CLI `npm run db:build` producing validated `public/data/tracks.json`

- [ ] **Step 1: Write failing tests for inclusion boundary, anti-false-positive link scoring, and override merging**

- `tests/pipeline/inclusion.test.ts`:
  - `test_includes_ive_vocalists_and_post_ive_kotoko`: includes KOTOKO post-I've (`Light My Fire`), 川田まみ (`緋色の空`), MELL (`Red fraction`), 島みやえい子, 詩月カオリ.
  - `test_excludes_instrumentals_live_gamesize_and_external_vocalists`: excludes `-instrumental-`, `(live)`, `(game size)`, and external singer tracks (e.g., 黒崎真音 composed by I've creator).
- `tests/pipeline/resolvers.test.ts` *(pins Review Focus #3)*:
  - `test_accepts_exact_artist_and_title_match`: marks `status: 'available'` with verified URL.
  - `test_rejects_wrong_artist_same_title`: e.g., another artist's `Shooting Star` returns `{ status: 'unverified', link: undefined }`, never `'available'` and never `'unreleased'`.
  - `test_prefers_topic_or_official_channel_on_ytmusic`: prefers `KOTOKO - Topic` over fan reuploads.
- `tests/pipeline/merge.test.ts`:
  - `test_applies_overrides_and_preserves_confirmed_unreleased`: manual `overrides.json` entries overwrite auto-resolved links, add aliases, and set confirmed `'unreleased'` status without being clobbered on rebuild.
  - `test_groups_remix_under_original_parentId`: links `-remix-` variant to original `parentId`.

- [ ] **Step 2: Run tests to verify failure**

Run: `npm test -- tests/pipeline/`
Expected: FAIL

- [ ] **Step 3: Implement pipeline modules (`cache.ts`, `sources/`, `resolvers/`, `merge.ts`, `buildDb.ts`)**

- `musicbrainz.ts`: Queries MusicBrainz API with polite `User-Agent` and `>= 1100ms` throttle + disk cache in `data/.cache/`; applies `shouldIncludeRawTrack`.
- `metadata.ts`: Enriches `tieUp`, `isR18` (from VNDB API v2 age rating), `titleKana`, and `aliases` via Wikidata, VNDB API v2, and Japanese Wikipedia API.
- `spotify.ts`: Official Spotify Web API Client Credentials flow (`SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`), `market=JP` primary lookup with global fallback, strict `scoreStreamingCandidate` gate (`>= 0.85` title+artist match).
- `ytmusic.ts`: Local-only YouTube Music adapter (injectable runner so tests run offline with mocks; real local run uses `ytmusic-api`), prioritizing Topic/official artist channels with strict threshold.
- `merge.ts` & `buildDb.ts`: Merges sources + `data/overrides.json`, runs `validateTrackDatabase` and `assertGzipBudget(..., 512000)`, writes `public/data/tracks.json`. Supports `--seed-only` mode for CI/offline builds without API keys.

- [ ] **Step 4: Run pipeline unit tests and seed DB build**

Run: `npm test -- tests/pipeline/ && npm run db:build -- --seed-only`
Expected: PASS and `public/data/tracks.json` generated under gzip budget.

- [ ] **Step 5: Commit**

```bash
git add scripts/pipeline/ tests/pipeline/ package.json
git commit -m "feat: add offline I've catalog ingestion and link resolution pipeline"
```

---

### Task 3: Browser-Side Messy-Paste Parser & Fuzzy Matching Engine (Issue #3)

**Files:**
- Create: `src/engine/normalize.ts`, `src/engine/segment.ts`, `src/engine/matcher.ts`, `src/engine/searchLinks.ts`
- Test: `tests/engine/normalize.test.ts`, `tests/engine/matcher.test.ts`

**Interfaces:**
- Consumes: `TrackRecord`, `TrackDatabase` from Task 1
- Produces:
  - `normalizeText(input: string): string` and `stripTweetNoise(input: string): string` in `src/engine/normalize.ts`
  - `parseAndMatchTracks(rawInput: string, db: TrackDatabase): ParseResult` in `src/engine/matcher.ts`, where:
    - `ParseResult = { matches: MatchedTrack[]; unmatched: UnmatchedFragment[]; elapsedMs: number }`
    - `MatchedTrack = { track: TrackRecord; matchedText: string; confidence: number; matchReason: 'exact' | 'alias' | 'substring' | 'fuzzy' | 'tieUp'; alternatives: TrackRecord[] }`
    - `UnmatchedFragment = { text: string; youtubeSearchUrl: string }`
  - `buildFallbackSearchLinks(title: string, artist?: string): { youtube: string; youtubeMusic: string; spotify: string }` in `src/engine/searchLinks.ts`

- [ ] **Step 1: Write failing tests covering real-world X/Twitter pastes and Review Focus #1, #2, #5**

Create `tests/engine/normalize.test.ts` and `tests/engine/matcher.test.ts`:
- `test_parses_newline_bulleted_5_to_6_songs`: handles `・`, `-`, `①`, `1.`, `♪`, trailing commentary, full-width/half-width, `〜`/`~`.
- `test_parses_single_line_mixed_prose_and_quotes`: handles `「Re-sublimity」「Shooting Star」あとさくらんぼキッスと緋色の空`.
- `test_parses_full_tweet_with_mentions_hashtags_urls`: ignores `@user`, `#IveSound`, `https://t.co/...`, extracts embedded song titles and partial titles (`さくらんぼキッス` -> `さくらんぼキッス 〜爆発だも〜ん〜`, `リサブリ` -> `Re-sublimity`).
- `test_boosts_artist_cooccurrence_and_prefers_original_version`: artist hint (`KOTOKO`, `川田まみ`) resolves ambiguity; puts original first and remixes in `alternatives`.
- `test_prevents_short_title_false_positives_in_prose` *(Review Focus #1)*: prose containing `no`, `a`, `days`, `Wing` as ordinary words produces 0 false matches, while standalone/quoted `「Wing」` or `Wing / KOTOKO` matches.
- `test_deduplicates_repeated_and_overlapping_mentions` *(Review Focus #2)*: `「Re-sublimity」神曲！リサブリ最高！` yields exactly 1 card for `Re-sublimity` and no overlapping substring ghosts.
- `test_handles_empty_noise_and_10000_char_paste_under_200ms` *(Review Focus #5)*: empty text, URL/emoji-only text, and a 10,000-char messy thread dump finish in `< 200ms` with valid `ParseResult`.
- `test_preserves_plausible_unmatched_fragments_with_youtube_search_url`: unknown song lines appear in `unmatched` with encoded YouTube search URL, while pure chatter is filtered out.

- [ ] **Step 2: Run tests to verify failure**

Run: `npm test -- tests/engine/`
Expected: FAIL

- [ ] **Step 3: Implement `normalize.ts`, `segment.ts`, `matcher.ts`, and `searchLinks.ts`**

- `normalize.ts`: NFKC normalization, case folding, wave-dash/hyphen unification, katakana-to-hiragana helper, URL/mention/hashtag/bullet cleaner.
- `segment.ts`: Splits on newlines, quotes (`「」`, `『』`, `""`), and list separators (`、`, `/`, `・`), plus runs a pre-indexed longest-first dictionary span scan across prose chunks so inline song titles are extracted and consumed without overlap.
- `matcher.ts`: Builds lightweight in-memory index once per `TrackDatabase`; enforces short-title boundary guard (`titleNorm.length <= 4`), artist co-occurrence boost, tie-up alias matching, bounded Levenshtein/trigram fuzzy matching for typos, original-over-remix ranking, deduplication by `track.id`, and a safe input cap/chunking guard for 10k+ pastes.
- `searchLinks.ts`: Constructs properly URL-encoded `music.youtube.com/search?q=...`, `open.spotify.com/search/...`, and `www.youtube.com/results?search_query=...` URLs.

- [ ] **Step 4: Run tests and typecheck**

Run: `npm test -- tests/engine/ && npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/engine/ tests/engine/
git commit -m "feat: implement client-side messy paste parser and fuzzy track matcher"
```

---

### Task 4: Multilingual Responsive Web UI, R-18 Masking & Static Deployment (Issue #4)

**Files:**
- Create: `src/i18n/messages.ts`, `src/data/samples.ts`
- Create: `src/components/PasteInput.tsx`, `src/components/TrackCard.tsx`, `src/components/UnmatchedSection.tsx`
- Modify: `src/App.tsx`, `src/index.css`
- Create: `.github/workflows/deploy.yml`
- Test: `tests/ui/App.test.tsx`

**Interfaces:**
- Consumes: `TrackDatabase`, `parseAndMatchTracks`, `buildFallbackSearchLinks` from Tasks 1 & 3
- Produces: Complete static web bundle (`dist/`) ready for GitHub Pages / Cloudflare Pages

- [ ] **Step 1: Write failing UI tests covering paste flow, streaming/unreleased/unverified states, JA/EN switch, and Review Focus #4**

Create `tests/ui/App.test.tsx`:
- `test_renders_parsed_tracks_with_direct_and_fallback_links`: pasting 5–6 mixed songs renders direct YouTube Music & Spotify links for `available`, `サブスク未配信` badge + album/tie-up + YouTube search for `unreleased`, and `配信未確認` badge + YT Music/Spotify search for `unverified`.
- `test_masks_r18_tieup_by_default_and_reveals_on_tap_or_global_toggle` *(Review Focus #4)*: verifies `isR18: true` tie-up title text is NOT visible on initial render, becomes visible after clicking the card's reveal button or the global R-18 toggle.
- `test_sample_demos_contain_no_r18_tracks` *(Review Focus #4)*: parses every preset in `src/data/samples.ts` against the seed DB and asserts zero matched tracks have `tieUp?.isR18 === true`.
- `test_switches_between_japanese_and_english_ui`: toggles JA/EN UI labels and verifies CC-BY-SA attribution footer is rendered.
- `test_expands_alternative_candidates_and_shows_unmatched_section`: expands collapsed alternative versions and displays unmatched fragments with YouTube search fallback.

- [ ] **Step 2: Run tests to verify failure**

Run: `npm test -- tests/ui/App.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implement UI components, i18n, samples, `App.tsx`, and `.github/workflows/deploy.yml`**

- Mobile-first clean layout optimized for X in-app browsers (large tap targets, clean contrast, fast paste flow, 1-tap clipboard paste with graceful fallback if clipboard permission denied).
- `TrackCard.tsx`: Shows official title, vocalists, representative album & year, tie-up (masked pill with tap-to-reveal when `isR18 && !showAllR18`), direct link buttons with `target="_blank" rel="noopener noreferrer"`, clear `unreleased` / `unverified` badges and fallback search buttons, matched snippet tag, and collapsible alternatives.
- Footer includes clear CC-BY-SA attribution for Wikipedia/MusicBrainz/VNDB metadata.
- `.github/workflows/deploy.yml`: Runs `npm ci && npm run typecheck && npm test && npm run build` and deploys `dist/` to GitHub Pages on push to `main`.

- [ ] **Step 4: Run full test suite, typecheck, and production build**

Run: `npm run typecheck && npm test && npm run build`
Expected: All tests PASS and `dist/` builds cleanly.

- [ ] **Step 5: Commit**

```bash
git add src/ tests/ui/ .github/workflows/deploy.yml
git commit -m "feat: build multilingual static web UI and Pages deploy workflow"
```
