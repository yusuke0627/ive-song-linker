import { useState, type MouseEvent } from 'react';
import type { MatchedTrack } from '../engine/matcher';
import { buildFallbackSearchLinks } from '../engine/searchLinks';
import type { Locale, Messages } from '../i18n/messages';
import type { TieUpInfo, TrackRecord } from '../types/track';

export interface TrackCardProps {
  /** マッチ結果1件分 */
  match: MatchedTrack;
  /** 現在の表示言語 */
  locale: Locale;
  /** 表示言語に対応するメッセージ定義 */
  messages: Messages;
  /** ヘッダーの全体 R-18 表示トグル状態（既定値: true） */
  showAllR18: boolean;
  /** フォールバック検索クエリに歌手名を含めるか（既定値: true） */
  includeArtistInSearch?: boolean;
  /** この楽曲が既読（チェック済み）かどうか */
  isRead?: boolean;
  /** 楽曲リンククリック時に既読として記録するコールバック */
  onMarkRead?: (trackId: string) => void;
  /** 既読／未読を手動トグルするコールバック */
  onToggleRead?: (trackId: string) => void;
}

/** 表示言語に合わせてアーティスト名文字列を整形する */
function formatArtists(track: TrackRecord, locale: Locale): string {
  const primary = track.artists.join(' / ');
  if (locale === 'en' && track.artistRomaji.length > 0) {
    const romaji = track.artistRomaji.join(' / ');
    if (romaji.toLowerCase() !== primary.toLowerCase()) {
      return `${romaji} (${primary})`;
    }
    return romaji;
  }
  return primary;
}

/** 代表収録アルバム情報を読みやすく整形する */
function formatPrimaryAlbum(track: TrackRecord): string | null {
  const firstAlbum = track.albums[0];
  if (!firstAlbum) {
    return null;
  }
  return firstAlbum.year
    ? `${firstAlbum.title} (${firstAlbum.year})`
    : firstAlbum.title;
}

interface TieUpBadgeProps {
  tieUp: TieUpInfo | null;
  messages: Messages;
  showAllR18: boolean;
}

/**
 * タイアップ作品バッジ。
 * ヘッダーの全体 R-18 表示トグルはデフォルト ON のため初期表示では作品名を表示し、
 * 全体トグルが OFF の間は `tieUp.isR18 === true` の作品タイトル文字列を
 * 個別タップで展開されるまで DOM に一切描画しない（伏せボタンのみ表示する）。
 */
function TieUpBadge({ tieUp, messages, showAllR18 }: TieUpBadgeProps) {
  const [localRevealed, setLocalRevealed] = useState(false);
  const [prevShowAllR18, setPrevShowAllR18] = useState(showAllR18);

  // 全体トグルが切り替わったら個別展開状態をリセットし、OFF 時に全カードが確実に伏せられるようにする
  if (prevShowAllR18 !== showAllR18) {
    setPrevShowAllR18(showAllR18);
    if (localRevealed) {
      setLocalRevealed(false);
    }
  }

  if (!tieUp) {
    return null;
  }

  const isRevealed = !tieUp.isR18 || showAllR18 || localRevealed;

  if (!isRevealed) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setLocalRevealed(true)}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-fuchsia-400/55 bg-fuchsia-950/55 px-3 py-1.5 text-xs font-semibold text-fuchsia-100 transition hover:border-fuchsia-300 hover:bg-fuchsia-900/60"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className="h-3.5 w-3.5 shrink-0 text-fuchsia-300"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 15v2m-6 4h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2Zm10-10V7a4 4 0 0 0-8 0v4h8Z"
            />
          </svg>
          <span>{messages.track.r18MaskedButton(tieUp.category)}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      {tieUp.isR18 && (
        <span className="inline-flex items-center rounded-md border border-fuchsia-400/60 bg-fuchsia-950/70 px-2 py-0.5 font-semibold text-fuchsia-200">
          {messages.track.r18Badge}
        </span>
      )}
      <span className="inline-flex items-center rounded-md border border-indigo-400/45 bg-indigo-950/65 px-2 py-0.5 font-medium text-indigo-200">
        {messages.track.tieUpCategories[tieUp.category]}
      </span>
      <span className="font-medium text-slate-100">{tieUp.title}</span>
      {tieUp.role && (
        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-cyan-200">
          {tieUp.role}
        </span>
      )}
      {tieUp.isR18 && !showAllR18 && (
        <button
          type="button"
          onClick={() => setLocalRevealed(false)}
          className="ml-1 rounded border border-slate-600 px-2 py-0.5 text-[11px] font-medium text-slate-300 transition hover:border-slate-400 hover:text-white"
        >
          {messages.track.r18HideButton}
        </button>
      )}
    </div>
  );
}

interface StreamingActionsProps {
  track: TrackRecord;
  messages: Messages;
  includeArtistInSearch: boolean;
  compact?: boolean;
  /** いずれかの配信・検索リンクがクリック（中クリック含む）されたときの通知 */
  onLinkActivate?: () => void;
}

/**
 * プラットフォーム別の 3 値配信状態（available / unreleased / unverified）に応じた
 * 直リンクボタン・状態バッジ・フォールバック検索リンクに加え、
 * YouTube Music とは独立した通常版 YouTube 検索リンクを全カードに常設する。
 */
function StreamingActions({
  track,
  messages,
  includeArtistInSearch,
  compact = false,
  onLinkActivate,
}: StreamingActionsProps) {
  const { spotify: spStatus, youtubeMusic: ytStatus } = track.availability;
  const spLink =
    spStatus === 'available' && track.links.spotify?.verified
      ? track.links.spotify
      : undefined;
  const ytLink =
    ytStatus === 'available' && track.links.youtubeMusic?.verified
      ? track.links.youtubeMusic
      : undefined;

  const fallback = buildFallbackSearchLinks(track.title, track.artists[0], {
    includeArtist: includeArtistInSearch,
  });
  const primaryAlbum = formatPrimaryAlbum(track);
  const bothUnreleased = spStatus === 'unreleased' && ytStatus === 'unreleased';
  const bothUnverified = spStatus === 'unverified' && ytStatus === 'unverified';

  const buttonHeight = compact ? 'min-h-9 px-3 py-1.5 text-xs' : 'min-h-11 px-4 py-2 text-sm';

  // 左クリック・中クリック（ホイールクリック）のいずれでも既読マークを付与する
  const handleLinkClick = () => {
    onLinkActivate?.();
  };
  const handleLinkAuxClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button === 1) {
      onLinkActivate?.();
    }
  };

  // YouTube Music とは明確に区別した通常版 YouTube（歌手名 + 曲名）検索リンク（全カード共通で 1 件のみ描画）
  const regularYoutubeSearchButton = (
    <a
      href={fallback.youtube}
      target="_blank"
      rel="noopener noreferrer"
      title={messages.track.searchYoutubeHint}
      onClick={handleLinkClick}
      onAuxClick={handleLinkAuxClick}
      className={`inline-flex ${buttonHeight} items-center gap-2 rounded-xl border border-cyan-400/50 bg-slate-900/90 font-medium text-cyan-100 transition hover:border-cyan-300 hover:bg-cyan-950/60`}
    >
      <YoutubeVideoIcon />
      <span>
        {messages.track.searchYoutube}
        <span className="sr-only">
          {' '}
          ({messages.track.searchYoutubeAriaContext} / {track.title})
        </span>
      </span>
      <ExternalIcon />
    </a>
  );

  // 両プラットフォームとも未配信確定の場合
  if (bothUnreleased) {
    return (
      <div className="space-y-2.5">
        <div className="rounded-xl border border-amber-400/45 bg-amber-950/35 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/60 bg-amber-500/20 px-2.5 py-0.5 text-xs font-semibold text-amber-200">
              <span aria-hidden="true">◎</span>
              <span>{messages.track.unreleasedBadge}</span>
            </span>
            {primaryAlbum && (
              <span className="text-xs font-semibold text-amber-100">
                {messages.track.albumLabel}: {primaryAlbum}
              </span>
            )}
          </div>
          {!compact && (
            <p className="mt-1.5 text-xs leading-relaxed text-amber-100/90">
              {messages.track.unreleasedNote}
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2">{regularYoutubeSearchButton}</div>
      </div>
    );
  }

  // 両プラットフォームとも配信未確認の場合
  if (bothUnverified) {
    return (
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/55 bg-sky-500/15 px-2.5 py-0.5 text-xs font-semibold text-sky-200">
            <span aria-hidden="true">?</span>
            <span>{messages.track.unverifiedBadge}</span>
          </span>
          {!compact && (
            <span className="text-xs text-slate-300">
              {messages.track.unverifiedNote}
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <a
            href={fallback.youtubeMusic}
            target="_blank"
            rel="noopener noreferrer"
            onClick={handleLinkClick}
            onAuxClick={handleLinkAuxClick}
            className={`inline-flex ${buttonHeight} items-center gap-2 rounded-xl border border-rose-400/45 bg-slate-900/90 font-medium text-rose-100 transition hover:border-rose-300 hover:bg-rose-950/50`}
          >
            <SearchIcon />
            <span>
              {messages.track.searchYoutubeMusic}
              <span className="sr-only"> ({track.title})</span>
            </span>
            <ExternalIcon />
          </a>

          <a
            href={fallback.spotify}
            target="_blank"
            rel="noopener noreferrer"
            onClick={handleLinkClick}
            onAuxClick={handleLinkAuxClick}
            className={`inline-flex ${buttonHeight} items-center gap-2 rounded-xl border border-emerald-400/45 bg-slate-900/90 font-medium text-emerald-100 transition hover:border-emerald-300 hover:bg-emerald-950/50`}
          >
            <SearchIcon />
            <span>
              {messages.track.searchSpotify}
              <span className="sr-only"> ({track.title})</span>
            </span>
            <ExternalIcon />
          </a>

          {regularYoutubeSearchButton}
        </div>
      </div>
    );
  }

  // 両方配信済み、またはプラットフォームごとに状態が混在している場合
  const hasMixedNonAvailable = !ytLink || !spLink;

  return (
    <div className="space-y-2.5">
      {hasMixedNonAvailable && (
        <div className="flex flex-wrap items-center gap-2">
          {!ytLink && (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                ytStatus === 'unreleased'
                  ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                  : 'border-sky-400/55 bg-sky-500/15 text-sky-200'
              }`}
            >
              <span aria-hidden="true">
                {ytStatus === 'unreleased' ? '◎' : '?'}
              </span>
              <span>
                {ytStatus === 'unreleased'
                  ? messages.track.platformUnreleasedBadge('YouTube Music')
                  : messages.track.platformUnverifiedBadge('YouTube Music')}
              </span>
            </span>
          )}
          {!spLink && (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                spStatus === 'unreleased'
                  ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                  : 'border-sky-400/55 bg-sky-500/15 text-sky-200'
              }`}
            >
              <span aria-hidden="true">
                {spStatus === 'unreleased' ? '◎' : '?'}
              </span>
              <span>
                {spStatus === 'unreleased'
                  ? messages.track.platformUnreleasedBadge('Spotify')
                  : messages.track.platformUnverifiedBadge('Spotify')}
              </span>
            </span>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {/* YouTube Music スロット */}
        {ytLink ? (
          <a
            href={ytLink.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={handleLinkClick}
            onAuxClick={handleLinkAuxClick}
            className={`inline-flex ${buttonHeight} items-center gap-2 rounded-xl border border-rose-400/70 bg-rose-600/90 font-semibold text-white shadow-sm shadow-rose-950/40 transition hover:bg-rose-500`}
          >
            <PlayIcon />
            <span>
              {messages.track.openYoutubeMusic}
              <span className="sr-only"> ({track.title})</span>
            </span>
            <ExternalIcon />
          </a>
        ) : ytStatus !== 'unreleased' ? (
          <a
            href={fallback.youtubeMusic}
            target="_blank"
            rel="noopener noreferrer"
            onClick={handleLinkClick}
            onAuxClick={handleLinkAuxClick}
            className={`inline-flex ${buttonHeight} items-center gap-2 rounded-xl border border-rose-400/45 bg-slate-900/90 font-medium text-rose-100 transition hover:border-rose-300 hover:bg-rose-950/50`}
          >
            <SearchIcon />
            <span>
              {messages.track.searchYoutubeMusic}
              <span className="sr-only"> ({track.title})</span>
            </span>
            <ExternalIcon />
          </a>
        ) : null}

        {/* Spotify スロット */}
        {spLink ? (
          <a
            href={spLink.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={handleLinkClick}
            onAuxClick={handleLinkAuxClick}
            className={`inline-flex ${buttonHeight} items-center gap-2 rounded-xl border border-emerald-400/70 bg-emerald-600/90 font-semibold text-white shadow-sm shadow-emerald-950/40 transition hover:bg-emerald-500`}
          >
            <PlayIcon />
            <span>
              {messages.track.openSpotify}
              <span className="sr-only"> ({track.title})</span>
            </span>
            <ExternalIcon />
          </a>
        ) : spStatus !== 'unreleased' ? (
          <a
            href={fallback.spotify}
            target="_blank"
            rel="noopener noreferrer"
            onClick={handleLinkClick}
            onAuxClick={handleLinkAuxClick}
            className={`inline-flex ${buttonHeight} items-center gap-2 rounded-xl border border-emerald-400/45 bg-slate-900/90 font-medium text-emerald-100 transition hover:border-emerald-300 hover:bg-emerald-950/50`}
          >
            <SearchIcon />
            <span>
              {messages.track.searchSpotify}
              <span className="sr-only"> ({track.title})</span>
            </span>
            <ExternalIcon />
          </a>
        ) : null}

        {/* 通常版 YouTube 検索スロット（全カードに常設・重複なし） */}
        {regularYoutubeSearchButton}
      </div>
    </div>
  );
}

/** 楽曲仕分け結果カード */
export function TrackCard({
  match,
  locale,
  messages,
  showAllR18,
  includeArtistInSearch = true,
  isRead = false,
  onMarkRead,
  onToggleRead,
}: TrackCardProps) {
  const { track, matchedText, matchReason, alternatives } = match;
  const artistsLabel = formatArtists(track, locale);
  const primaryAlbum = formatPrimaryAlbum(track);
  const bothUnreleased =
    track.availability.spotify === 'unreleased' &&
    track.availability.youtubeMusic === 'unreleased';

  const handleMarkTrackRead = () => {
    onMarkRead?.(track.id);
  };

  return (
    <article
      data-testid={`track-card-${track.id}`}
      data-read={isRead ? 'true' : 'false'}
      className={`ive-panel relative overflow-hidden rounded-2xl p-4 sm:p-5 ${
        isRead ? 'ive-panel-read' : ''
      }`}
    >
      {/* カード上部の控えめなネオンアクセントライン（既読時は落ち着いたエメラルドトーンへ切替） */}
      <div
        aria-hidden="true"
        className={`absolute inset-x-0 top-0 h-0.5 ${
          isRead
            ? 'bg-gradient-to-r from-emerald-400/65 via-teal-400/40 to-transparent'
            : bothUnreleased
              ? 'bg-gradient-to-r from-amber-400/80 via-orange-400/70 to-transparent'
              : 'bg-gradient-to-r from-cyan-400/85 via-indigo-400/70 to-fuchsia-400/55'
        }`}
      />

      {/* ヘッダー部：正式曲名・バージョン・既読トグル・アーティスト・アルバム */}
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-bold tracking-tight text-white sm:text-xl">
              {track.title}
            </h3>
            {track.versionType !== 'original' && (
              <span className="rounded-md border border-cyan-400/45 bg-cyan-950/70 px-2 py-0.5 text-xs font-medium text-cyan-200">
                {messages.track.versionTypes[track.versionType]}
              </span>
            )}
            <button
              type="button"
              aria-pressed={isRead}
              onClick={() => onToggleRead?.(track.id)}
              title={
                isRead
                  ? messages.track.markUnreadHint
                  : messages.track.markReadHint
              }
              className={`inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold transition ${
                isRead
                  ? 'border-emerald-400/65 bg-emerald-500/20 text-emerald-200 hover:border-emerald-300 hover:bg-emerald-500/30'
                  : 'border-slate-700/85 bg-slate-900/75 text-slate-300 hover:border-cyan-400/55 hover:text-cyan-100'
              }`}
            >
              <span>
                {isRead
                  ? messages.track.readBadge
                  : messages.track.unreadAction}
                <span className="sr-only"> ({track.title})</span>
              </span>
            </button>
          </div>

          {/* 入力テキスト内の一致スニペット表示 */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-300">
            <span className="rounded-md border border-slate-700 bg-slate-900/90 px-2 py-0.5 text-slate-200">
              {messages.track.matchedSnippet(matchedText)}
            </span>
            <span className="rounded-md bg-slate-800/90 px-1.5 py-0.5 text-[11px] font-medium text-cyan-300">
              {messages.track.matchReasons[matchReason]}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-200">
          <span className="font-medium text-cyan-100">{artistsLabel}</span>
          {primaryAlbum && !bothUnreleased && (
            <span className="text-xs text-slate-300 sm:text-sm">
              <span className="text-slate-400">{messages.track.albumLabel}: </span>
              {primaryAlbum}
            </span>
          )}
        </div>

        {/* タイアップ作品表示（デフォルト表示・全体 R-18 トグル OFF 時は完全マスク） */}
        {track.tieUp && (
          <div className="pt-1">
            <TieUpBadge
              tieUp={track.tieUp}
              messages={messages}
              showAllR18={showAllR18}
            />
          </div>
        )}
      </div>

      {/* ストリーミング直リンク／未配信・未確認フォールバック領域 */}
      <div className="mt-4">
        <StreamingActions
          track={track}
          messages={messages}
          includeArtistInSearch={includeArtistInSearch}
          onLinkActivate={handleMarkTrackRead}
        />
      </div>

      {/* 折りたたみ可能な別候補・別バージョン一覧（ネイティブ details/summary を採用） */}
      {alternatives.length > 0 && (
        <details className="ive-disclosure mt-4 rounded-xl border border-slate-700/80 bg-slate-950/70">
          <summary className="ive-disclosure-summary flex min-h-10 cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-slate-900/80 sm:text-sm">
            <span>{messages.track.alternativesSummary(alternatives.length)}</span>
          </summary>
          <ul
            role="list"
            className="divide-y divide-slate-800/90 border-t border-slate-800/90 px-3.5 py-2"
          >
            {alternatives.map((alt) => {
              const altAlbum = formatPrimaryAlbum(alt);
              return (
                <li key={alt.id} className="space-y-2 py-3 first:pt-2 last:pb-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-white">
                      {alt.title}
                    </span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-medium text-cyan-200">
                      {messages.track.versionTypes[alt.versionType]}
                    </span>
                    <span className="text-xs text-slate-300">
                      {formatArtists(alt, locale)}
                    </span>
                    {altAlbum && (
                      <span className="text-xs text-slate-400">
                        · {altAlbum}
                      </span>
                    )}
                  </div>
                  {alt.tieUp && (
                    <TieUpBadge
                      tieUp={alt.tieUp}
                      messages={messages}
                      showAllR18={showAllR18}
                    />
                  )}
                  <StreamingActions
                    track={alt}
                    messages={messages}
                    includeArtistInSearch={includeArtistInSearch}
                    compact
                    onLinkActivate={handleMarkTrackRead}
                  />
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </article>
  );
}

/** 装飾用の再生アイコン */
function PlayIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="currentColor"
      className="h-4 w-4 shrink-0"
    >
      <path d="M8 5.14v13.72a1 1 0 0 0 1.53.85l10.98-6.86a1 1 0 0 0 0-1.7L9.53 4.29A1 1 0 0 0 8 5.14Z" />
    </svg>
  );
}

/** 装飾用の検索アイコン */
function SearchIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      className="h-4 w-4 shrink-0"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="m21 21-4.35-4.35M17 11a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z"
      />
    </svg>
  );
}

/** 装飾用の通常版 YouTube 動画アイコン（YouTube Music と視覚的に区別） */
function YoutubeVideoIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      className="h-4 w-4 shrink-0 text-cyan-300"
    >
      <rect x="2.5" y="5" width="19" height="14" rx="4" />
      <path
        d="M10 9.25 15.25 12 10 14.75V9.25Z"
        fill="currentColor"
        stroke="none"
      />
    </svg>
  );
}

/** 装飾用の外部リンクアイコン */
function ExternalIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      className="h-3.5 w-3.5 shrink-0 opacity-85"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M13.5 6H18m0 0v4.5M18 6l-7.5 7.5M10.5 6H7a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-3.5"
      />
    </svg>
  );
}
