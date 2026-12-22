import type { UnmatchedFragment } from '../engine/matcher';
import { buildFallbackSearchLinks } from '../engine/searchLinks';
import type { Messages } from '../i18n/messages';

export interface UnmatchedSectionProps {
  /** DB に一致しなかった曲名らしい断片一覧 */
  unmatched: readonly UnmatchedFragment[];
  /** 入力テキスト全体から単一に確定できた歌手名（複数・不明時は null） */
  resolvedArtist?: string | null;
  /** フォールバック検索クエリに歌手名を含めるか（既定値: true） */
  includeArtistInSearch?: boolean;
  /** 表示言語に対応するメッセージ定義 */
  messages: Messages;
}

/**
 * データベースに一致しなかった候補断片を黙って消さずに一覧表示し、
 * 安全にエンコードされた YouTube / YouTube Music / Spotify の検索リンクへ誘導するセクション。
 */
export function UnmatchedSection({
  unmatched,
  resolvedArtist,
  includeArtistInSearch = true,
  messages,
}: UnmatchedSectionProps) {
  if (unmatched.length === 0) {
    return null;
  }

  return (
    <section
      data-testid="unmatched-section"
      aria-labelledby="unmatched-heading"
      className="ive-panel rounded-2xl border-slate-700/80 p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2
          id="unmatched-heading"
          className="text-base font-semibold text-slate-100"
        >
          {messages.unmatched.heading}
        </h2>
        <span className="rounded-full border border-slate-600 bg-slate-800 px-2 py-0.5 text-xs font-semibold text-slate-200">
          {unmatched.length}
        </span>
        {resolvedArtist && (
          <span
            data-testid="resolved-artist-badge"
            className="inline-flex items-center rounded-full border border-cyan-400/50 bg-cyan-950/60 px-2.5 py-0.5 text-xs font-semibold text-cyan-200"
          >
            {messages.unmatched.resolvedArtistBadge(resolvedArtist)}
          </span>
        )}
      </div>
      <p className="mt-1 text-xs leading-relaxed text-slate-300 sm:text-sm">
        {messages.unmatched.description}
      </p>

      <ul role="list" className="mt-3 space-y-2.5">
        {unmatched.map((fragment) => {
          const artistForQuery =
            resolvedArtist !== undefined
              ? (resolvedArtist ?? undefined)
              : fragment.inferredArtist;
          const fallback = buildFallbackSearchLinks(
            fragment.text,
            artistForQuery,
            { includeArtist: includeArtistInSearch },
          );

          return (
            <li
              key={fragment.text}
              className="flex flex-col gap-2.5 rounded-xl border border-slate-800 bg-slate-950/75 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="break-all text-sm font-medium text-slate-100">
                {fragment.text}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={fallback.youtube}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-cyan-400/45 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-cyan-100 transition hover:border-cyan-300 hover:bg-cyan-950/60"
                >
                  <SearchIcon />
                  <span>
                    {messages.unmatched.searchYoutube}
                    <span className="sr-only"> ({fragment.text})</span>
                  </span>
                </a>
                <a
                  href={fallback.youtubeMusic}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-rose-400/45 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-rose-100 transition hover:border-rose-300 hover:bg-rose-950/50"
                >
                  <SearchIcon />
                  <span>
                    {messages.unmatched.searchYoutubeMusic}
                    <span className="sr-only"> ({fragment.text})</span>
                  </span>
                </a>
                <a
                  href={fallback.spotify}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-400/45 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-emerald-100 transition hover:border-emerald-300 hover:bg-emerald-950/50"
                >
                  <SearchIcon />
                  <span>
                    {messages.unmatched.searchSpotify}
                    <span className="sr-only"> ({fragment.text})</span>
                  </span>
                </a>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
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
      className="h-3.5 w-3.5 shrink-0"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="m21 21-4.35-4.35M17 11a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z"
      />
    </svg>
  );
}
