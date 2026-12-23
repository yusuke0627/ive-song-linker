import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { PasteInput } from './components/PasteInput';
import { TrackCard } from './components/TrackCard';
import { UnmatchedSection } from './components/UnmatchedSection';
import { parseAndMatchTracks, type ParseResult } from './engine/matcher';
import {
  detectInitialLocale,
  MESSAGES,
  type Locale,
} from './i18n/messages';
import type { TrackDatabase } from './types/track';
import { useReadTracks } from './utils/readTracks';
import { hasShareHash, readShareHash } from './utils/shareLink';

/** 共有リンクを開いたときの読み込み失敗種別 */
type ShareLoadError = 'invalid' | 'unsupported';

/** URL から共有フラグメント（`#s=…`）だけを履歴を増やさずに取り除く */
function removeShareHashFromUrl(): void {
  if (typeof window === 'undefined' || !hasShareHash(window.location.hash)) {
    return;
  }
  const { pathname, search } = window.location;
  window.history.replaceState(window.history.state, '', `${pathname}${search}`);
}

export interface AppProps {
  /** テストや事前注入用の楽曲データベース（未指定時は ./data/tracks.json を取得する） */
  initialDb?: TrackDatabase;
  /** 初期表示言語（未指定時はブラウザ言語設定から自動判定する） */
  initialLocale?: Locale;
}

/** 取得した JSON が TrackDatabase の基本構造を満たしているか軽量チェックする */
function isTrackDatabasePayload(payload: unknown): payload is TrackDatabase {
  if (typeof payload !== 'object' || payload === null) {
    return false;
  }
  const candidate = payload as Partial<TrackDatabase>;
  return (
    typeof candidate.version === 'number' &&
    typeof candidate.generatedAt === 'string' &&
    Array.isArray(candidate.tracks)
  );
}

/**
 * I've Song Linker メインアプリケーション。
 * 1 画面完結で雑コピペ仕分け・多言語切替・全体 R-18 表示制御・CC-BY-SA クレジットを提供する。
 */
export function App({ initialDb, initialLocale }: AppProps = {}) {
  const [locale, setLocale] = useState<Locale>(
    () => initialLocale ?? detectInitialLocale(),
  );
  const [showAllR18, setShowAllR18] = useState(true);
  const [includeArtistInSearch, setIncludeArtistInSearch] = useState(true);
  const [rawInput, setRawInput] = useState('');
  const [db, setDb] = useState<TrackDatabase | null>(() => initialDb ?? null);
  const [isLoadingDb, setIsLoadingDb] = useState(() => !initialDb);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [shareLoadError, setShareLoadError] = useState<ShareLoadError | null>(
    null,
  );
  // 共有リンク展開の世代番号（古い展開結果で新しい入力を上書きしないために使う）
  const shareLoadTokenRef = useRef(0);
  const { isRead, markRead, toggleRead, clearAllRead, readCount } =
    useReadTracks();

  const includeArtistSwitchId = useId();
  const includeArtistHintId = useId();
  const r18SwitchId = useId();
  const messages = MESSAGES[locale];

  // ページ言語属性を現在選択中の UI 言語と同期する
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  // initialDb が未指定の場合は相対パス ./data/tracks.json から静的 DB を読み込む
  useEffect(() => {
    if (initialDb) {
      setDb(initialDb);
      setIsLoadingDb(false);
      setLoadError(null);
      return;
    }

    const controller = new AbortController();
    let active = true;

    async function loadDatabase() {
      setIsLoadingDb(true);
      setLoadError(null);
      try {
        const response = await fetch('./data/tracks.json', {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const json: unknown = await response.json();
        if (!isTrackDatabasePayload(json)) {
          throw new Error('Invalid track database format');
        }
        if (active) {
          setDb(json);
          setIsLoadingDb(false);
        }
      } catch (error) {
        if (!active || controller.signal.aborted) {
          return;
        }
        setLoadError(error instanceof Error ? error.message : 'Unknown error');
        setIsLoadingDb(false);
      }
    }

    void loadDatabase();

    return () => {
      active = false;
      controller.abort();
    };
  }, [initialDb, reloadTick]);

  const handleRetryLoad = useCallback(() => {
    setReloadTick((prev) => prev + 1);
  }, []);

  // 共有リンク（#s=…）から入力を復元する。DB 読み込みとは独立して並行に展開する
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    let active = true;

    async function loadFromShareHash() {
      const hash = window.location.hash;
      if (!hasShareHash(hash)) {
        return;
      }
      const token = ++shareLoadTokenRef.current;
      const result = await readShareHash(hash);
      // 展開中に利用者が入力した、または別の共有リンクへ切り替わった場合は古い結果を捨てる
      if (!active || token !== shareLoadTokenRef.current) {
        return;
      }
      if (result.kind === 'ok') {
        setRawInput(result.text);
        setShareLoadError(null);
      } else if (result.kind === 'invalid') {
        setRawInput('');
        setShareLoadError('invalid');
        removeShareHashFromUrl();
      } else if (result.kind === 'unsupported') {
        // 別のブラウザで開き直せるようフラグメントは残す
        setRawInput('');
        setShareLoadError('unsupported');
      }
    }

    void loadFromShareHash();
    const handleHashChange = () => {
      void loadFromShareHash();
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => {
      active = false;
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, []);

  // 利用者による入力変更（手入力・貼り付け・クリア・サンプル）では URL の共有フラグメントを外し、URL と中身のずれを防ぐ
  const handleInputChange = useCallback((nextValue: string) => {
    shareLoadTokenRef.current += 1;
    setRawInput(nextValue);
    setShareLoadError(null);
    removeShareHashFromUrl();
  }, []);

  // 入力テキストの変化に応じてブラウザ内で即座に仕分けを実行する
  const parseResult: ParseResult | null = useMemo(() => {
    if (!db || !rawInput.trim()) {
      return null;
    }
    return parseAndMatchTracks(rawInput, db);
  }, [db, rawInput]);

  const hasInput = rawInput.trim().length > 0;

  return (
    <div className="ive-backdrop flex min-h-screen flex-col">
      {/* ヘッダー：ブランドロゴ・言語切替・全体 R-18 表示トグル */}
      <header className="sticky top-0 z-20 border-b border-cyan-500/20 bg-slate-950/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-cyan-400/50 bg-gradient-to-br from-cyan-500/25 via-indigo-500/25 to-fuchsia-500/25 text-cyan-300 shadow-sm shadow-cyan-500/20"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="h-5 w-5"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm12-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"
                />
              </svg>
            </span>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-white sm:text-xl">
                {messages.appTitle}
              </h1>
              <p className="hidden text-xs text-slate-300 sm:block">
                {messages.appSubtitle}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            {/* フォールバック検索に歌手名を含めるスイッチ */}
            <label
              htmlFor={includeArtistSwitchId}
              title={messages.header.includeArtistToggleHint}
              className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-slate-700/90 bg-slate-900/90 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:border-cyan-400/60"
            >
              <input
                id={includeArtistSwitchId}
                type="checkbox"
                role="switch"
                checked={includeArtistInSearch}
                onChange={(event) =>
                  setIncludeArtistInSearch(event.target.checked)
                }
                aria-describedby={includeArtistHintId}
                className="ive-switch-input ive-switch-cyan"
              />
              <span className="select-none">
                {messages.header.includeArtistToggleLabel}
              </span>
              <span id={includeArtistHintId} className="sr-only">
                {messages.header.includeArtistToggleHint}
              </span>
            </label>

            {/* 全体 R-18 作品名表示スイッチ（既定値: ON・OFF 時に伏せ表示） */}
            <label
              htmlFor={r18SwitchId}
              title={messages.header.r18ToggleHint}
              className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-slate-700/90 bg-slate-900/90 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:border-fuchsia-400/60"
            >
              <input
                id={r18SwitchId}
                type="checkbox"
                role="switch"
                checked={showAllR18}
                onChange={(event) => setShowAllR18(event.target.checked)}
                className="ive-switch-input"
              />
              <span className="select-none">{messages.header.r18ToggleLabel}</span>
            </label>

            {/* 日本語 / 英語 切替グループ */}
            <div
              role="group"
              aria-label={messages.header.languageGroupLabel}
              className="inline-flex rounded-xl border border-slate-700/90 bg-slate-900/90 p-0.5"
            >
              <button
                type="button"
                aria-pressed={locale === 'ja'}
                onClick={() => setLocale('ja')}
                className={`min-h-9 rounded-lg px-3 text-xs font-semibold transition ${
                  locale === 'ja'
                    ? 'bg-cyan-400 text-slate-950 shadow-sm'
                    : 'text-slate-200 hover:text-white'
                }`}
              >
                日本語
              </button>
              <button
                type="button"
                aria-pressed={locale === 'en'}
                onClick={() => setLocale('en')}
                className={`min-h-9 rounded-lg px-3 text-xs font-semibold transition ${
                  locale === 'en'
                    ? 'bg-cyan-400 text-slate-950 shadow-sm'
                    : 'text-slate-200 hover:text-white'
                }`}
              >
                EN
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* メイン領域 */}
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5 px-4 py-5 sm:px-6 sm:py-7">
        {/* モバイル向けサブタイトル */}
        <p className="text-xs leading-relaxed text-slate-300 sm:hidden">
          {messages.appSubtitle}
        </p>

        {/* 共有リンク読み込み失敗の警告 */}
        {shareLoadError && (
          <div
            role="alert"
            className="rounded-2xl border border-amber-400/55 bg-amber-950/50 p-4 text-sm leading-relaxed text-amber-100"
          >
            {shareLoadError === 'invalid'
              ? messages.share.loadInvalid
              : messages.share.loadUnsupported}
          </div>
        )}

        {/* 入力セクション */}
        <PasteInput
          value={rawInput}
          onChange={handleInputChange}
          locale={locale}
          messages={messages}
        />

        {/* DB 読み込み中／エラー表示 */}
        {isLoadingDb && (
          <div className="ive-panel flex items-center gap-3 rounded-2xl p-4 text-sm text-cyan-100">
            <progress
              aria-label={messages.status.loadingDb}
              className="h-2 w-24 overflow-hidden rounded-full accent-cyan-400"
            />
            <span>{messages.status.loadingDb}</span>
          </div>
        )}

        {loadError && !db && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-400/55 bg-rose-950/50 p-4 text-rose-100"
          >
            <h2 className="text-sm font-semibold">{messages.status.loadErrorTitle}</h2>
            <p className="mt-1 text-xs text-rose-200/90">
              {messages.status.loadErrorBody}
            </p>
            <button
              type="button"
              onClick={handleRetryLoad}
              className="mt-3 inline-flex min-h-10 items-center rounded-xl border border-rose-300/60 bg-rose-900/70 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-800"
            >
              {messages.status.retryButton}
            </button>
          </div>
        )}

        {/* 仕分け結果サマリーバー */}
        {db && parseResult && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-500/25 bg-slate-900/75 px-3.5 py-2.5 text-xs sm:text-sm">
            <div aria-live="polite" className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-full bg-cyan-400/15 px-2.5 py-0.5 font-semibold text-cyan-200">
                {messages.status.summaryMatched(parseResult.matches.length)}
              </span>
              {parseResult.unmatched.length > 0 && (
                <span className="inline-flex items-center rounded-full bg-slate-800 px-2.5 py-0.5 font-medium text-slate-200">
                  {messages.status.summaryUnmatched(parseResult.unmatched.length)}
                </span>
              )}
              {readCount > 0 && (
                <span
                  data-testid="read-count-badge"
                  className="inline-flex items-center rounded-full border border-emerald-400/45 bg-emerald-500/15 px-2.5 py-0.5 font-semibold text-emerald-200"
                >
                  {messages.status.summaryRead(readCount)}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {readCount > 0 && (
                <button
                  type="button"
                  onClick={clearAllRead}
                  title={messages.status.resetReadHint}
                  className="inline-flex min-h-8 cursor-pointer items-center rounded-lg border border-slate-600/90 bg-slate-800/90 px-2.5 py-1 text-xs font-semibold text-slate-100 transition hover:border-rose-400/60 hover:bg-rose-950/50 hover:text-rose-100"
                >
                  {messages.status.resetReadButton}
                </button>
              )}
              <div className="flex items-center gap-3 font-mono text-xs text-slate-300">
                <span>{messages.status.elapsedMs(parseResult.elapsedMs)}</span>
                <span className="hidden sm:inline">
                  {messages.status.catalogCount(db.tracks.length)}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* 入力が空でもブラウザ保存済みの既読マークがあれば件数表示＆一括リセットを提供 */}
        {db && !parseResult && readCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-slate-900/75 px-3.5 py-2 text-xs sm:text-sm">
            <span
              data-testid="read-count-badge"
              aria-live="polite"
              className="inline-flex items-center rounded-full border border-emerald-400/45 bg-emerald-500/15 px-2.5 py-0.5 font-semibold text-emerald-200"
            >
              {messages.status.summaryRead(readCount)}
            </span>
            <button
              type="button"
              onClick={clearAllRead}
              title={messages.status.resetReadHint}
              className="inline-flex min-h-8 cursor-pointer items-center rounded-lg border border-slate-600/90 bg-slate-800/90 px-2.5 py-1 text-xs font-semibold text-slate-100 transition hover:border-rose-400/60 hover:bg-rose-950/50 hover:text-rose-100"
            >
              {messages.status.resetReadButton}
            </button>
          </div>
        )}

        {/* 空入力時のガイドカード */}
        {db && !hasInput && (
          <section
            aria-labelledby="empty-state-heading"
            className="ive-panel rounded-2xl p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="empty-state-heading"
                className="text-base font-bold text-white sm:text-lg"
              >
                {messages.emptyState.title}
              </h2>
              <span className="rounded-full border border-cyan-400/40 bg-cyan-950/60 px-2.5 py-0.5 font-mono text-xs text-cyan-200">
                {messages.status.catalogCount(db.tracks.length)}
              </span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300 sm:text-sm">
              {messages.emptyState.subtitle}
            </p>
            <ol className="mt-4 grid gap-2.5 sm:grid-cols-3">
              {messages.emptyState.steps.map((step, index) => (
                <li
                  key={step}
                  className="rounded-xl border border-slate-800 bg-slate-950/75 p-3 text-xs leading-relaxed text-slate-200"
                >
                  <span className="mb-1 inline-flex h-6 w-6 items-center justify-center rounded-full bg-cyan-500/20 font-mono text-xs font-bold text-cyan-300">
                    {index + 1}
                  </span>
                  <p>{step}</p>
                </li>
              ))}
            </ol>
            <p className="mt-4 text-xs text-cyan-200/90">
              {messages.emptyState.multilingualNote}
            </p>
          </section>
        )}

        {/* 一致 0 件かつ未特定 0 件（純粋なノイズテキスト等）の場合 */}
        {db &&
          hasInput &&
          parseResult &&
          parseResult.matches.length === 0 &&
          parseResult.unmatched.length === 0 && (
            <section
              aria-labelledby="no-match-heading"
              className="ive-panel rounded-2xl p-5 text-center"
            >
              <h2
                id="no-match-heading"
                className="text-base font-semibold text-slate-100"
              >
                {messages.noMatch.title}
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300 sm:text-sm">
                {messages.noMatch.body}
              </p>
            </section>
          )}

        {/* 特定された楽曲カード一覧 */}
        {parseResult && parseResult.matches.length > 0 && (
          <section aria-labelledby="matched-results-heading" className="space-y-3.5">
            <h2 id="matched-results-heading" className="sr-only">
              {messages.track.matchedListHeading}
            </h2>
            <ul role="list" className="space-y-3.5">
              {parseResult.matches.map((match) => (
                <li key={match.track.id}>
                  <TrackCard
                    match={match}
                    locale={locale}
                    messages={messages}
                    showAllR18={showAllR18}
                    includeArtistInSearch={includeArtistInSearch}
                    isRead={isRead(match.track.id)}
                    onMarkRead={markRead}
                    onToggleRead={toggleRead}
                  />
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* 未特定候補セクション */}
        {parseResult && parseResult.unmatched.length > 0 && (
          <UnmatchedSection
            unmatched={parseResult.unmatched}
            resolvedArtist={parseResult.resolvedArtist}
            includeArtistInSearch={includeArtistInSearch}
            messages={messages}
            isRead={isRead}
            onMarkRead={markRead}
            onToggleRead={toggleRead}
          />
        )}
      </main>

      {/* フッター：Wikipedia (CC BY-SA 4.0) / MusicBrainz / VNDB クレジット表記 */}
      <footer className="mt-8 border-t border-slate-800/90 bg-slate-950/85">
        <div className="mx-auto w-full max-w-3xl space-y-2 px-4 py-6 text-xs leading-relaxed text-slate-300 sm:px-6">
          <p>
            {messages.footer.attributionPrefix}
            <a
              href="https://creativecommons.org/licenses/by-sa/4.0/"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-cyan-300 underline decoration-cyan-500/60 underline-offset-2 hover:text-cyan-200"
            >
              {messages.footer.wikipediaCredit}
            </a>
            {' / '}
            <a
              href="https://musicbrainz.org/"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-cyan-300 underline decoration-cyan-500/60 underline-offset-2 hover:text-cyan-200"
            >
              {messages.footer.musicBrainzCredit}
            </a>
            {' / '}
            <a
              href="https://vndb.org/"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-cyan-300 underline decoration-cyan-500/60 underline-offset-2 hover:text-cyan-200"
            >
              {messages.footer.vndbCredit}
            </a>
            {messages.footer.attributionSuffix}
          </p>
          <p className="text-slate-400">{messages.footer.disclaimer}</p>
        </div>
      </footer>
    </div>
  );
}
