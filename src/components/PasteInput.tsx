import { useEffect, useId, useRef, useState } from 'react';
import { SAMPLE_PRESETS } from '../data/samples';
import type { Locale, Messages } from '../i18n/messages';
import {
  buildShareUrl,
  exceedsXUrlLimit,
  isShareSupported,
} from '../utils/shareLink';

export interface PasteInputProps {
  /** 現在の入力テキスト */
  value: string;
  /** 入力テキスト変更ハンドラ */
  onChange: (nextValue: string) => void;
  /** 現在の表示言語 */
  locale: Locale;
  /** 表示言語に対応するメッセージ定義 */
  messages: Messages;
}

/** クリップボード操作のフィードバック状態 */
interface ClipboardNotice {
  tone: 'info' | 'warning';
  text: string;
}

/** 入力テキストと、そのテキストから生成した共有 URL の組 */
interface ShareUrlForText {
  sourceText: string;
  url: string;
}

/** ユーザーが共有メニューを閉じた（キャンセルした）ことによる例外か */
function isShareCancelled(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

/**
 * 雑コピペ入力エリア・ワンタップクリップボード貼り付け・全年齢サンプルデモ・共有リンク作成を提供するコンポーネント。
 * スマホの X アプリ内ブラウザでも片手で操作しやすい大きめのタップ領域を確保している。
 */
export function PasteInput({
  value,
  onChange,
  locale,
  messages,
}: PasteInputProps) {
  const textareaId = useId();
  const hintId = useId();
  const manualShareId = useId();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const manualShareRef = useRef<HTMLInputElement | null>(null);
  const [notice, setNotice] = useState<ClipboardNotice | null>(null);
  const [preparedShare, setPreparedShare] = useState<ShareUrlForText | null>(
    null,
  );
  const [manualShare, setManualShare] = useState<ShareUrlForText | null>(null);

  const shareSupported = isShareSupported();
  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const canCreateShareLink = shareSupported && value.trim().length > 0;
  // 入力が変わったら古いテキストの手動コピー欄は表示しない
  const visibleManualShareUrl =
    manualShare && manualShare.sourceText === value ? manualShare.url : null;

  // 入力が変わるたびに共有 URL を先回りで生成しておく。
  // iOS Safari などはクリック後に await を挟むとユーザー操作扱いが切れ、
  // クリップボード書き込みや共有メニューが拒否されるため、押下時は同期的に呼び出せるようにする。
  useEffect(() => {
    if (!shareSupported || !value.trim()) {
      return;
    }
    let active = true;
    buildShareUrl(value, window.location.href).then(
      (url) => {
        if (active) {
          setPreparedShare({ sourceText: value, url });
        }
      },
      () => {
        // 先回り生成に失敗してもボタン押下時に改めて生成する
      },
    );
    return () => {
      active = false;
    };
  }, [value, shareSupported]);

  // 手動コピー欄を表示したら、すぐコピーできるよう全選択しておく
  useEffect(() => {
    if (visibleManualShareUrl) {
      manualShareRef.current?.select();
    }
  }, [visibleManualShareUrl]);

  /** 共有 URL を取得する（先回り生成済みなら同期的に、未生成ならその場で生成してから）処理を実行する */
  function withShareUrl(action: (url: string) => Promise<void>) {
    if (preparedShare && preparedShare.sourceText === value) {
      void action(preparedShare.url);
      return;
    }
    buildShareUrl(value, window.location.href).then(
      (url) => action(url),
      () => {
        setNotice({ tone: 'warning', text: messages.share.createUnsupported });
      },
    );
  }

  /** 失敗時は手動コピー欄を表示し、URL 長超過なら X の警告も添える */
  function showManualShareFallback(url: string, sourceText: string, baseText: string) {
    setManualShare({ sourceText, url });
    setNotice({
      tone: 'warning',
      text: exceedsXUrlLimit(url)
        ? `${baseText} ${messages.share.exceedsXLimit}`
        : baseText,
    });
  }

  /** 共有 URL をクリップボードへコピーする（書き込みは await より前に同期的に開始する） */
  async function copyShareUrl(url: string) {
    const sourceText = value;
    try {
      if (
        typeof navigator === 'undefined' ||
        !navigator.clipboard ||
        typeof navigator.clipboard.writeText !== 'function'
      ) {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(url);
      setManualShare(null);
      setNotice(
        exceedsXUrlLimit(url)
          ? {
              tone: 'warning',
              text: `${messages.share.copied} ${messages.share.exceedsXLimit}`,
            }
          : { tone: 'info', text: messages.share.copied },
      );
    } catch {
      showManualShareFallback(url, sourceText, messages.share.copyFailed);
    }
  }

  /** OS の共有メニュー（Web Share API）で共有 URL を共有する */
  async function shareUrlNatively(url: string) {
    const sourceText = value;
    try {
      await navigator.share({ title: messages.appTitle, url });
      setManualShare(null);
      setNotice(
        exceedsXUrlLimit(url)
          ? { tone: 'warning', text: messages.share.exceedsXLimit }
          : null,
      );
    } catch (error) {
      if (isShareCancelled(error)) {
        return;
      }
      showManualShareFallback(url, sourceText, messages.share.shareFailed);
    }
  }

  /** クリップボードからテキストを読み取り、権限拒否時は手動貼り付け案内へフォールバックする */
  async function handleClipboardPaste() {
    if (
      typeof navigator === 'undefined' ||
      !navigator.clipboard ||
      typeof navigator.clipboard.readText !== 'function'
    ) {
      setNotice({
        tone: 'warning',
        text: messages.input.clipboardUnavailable,
      });
      textareaRef.current?.focus();
      return;
    }

    try {
      const clipText = await navigator.clipboard.readText();
      if (!clipText.trim()) {
        setNotice({
          tone: 'warning',
          text: messages.input.clipboardEmpty,
        });
        textareaRef.current?.focus();
        return;
      }

      onChange(clipText);
      setNotice({
        tone: 'info',
        text: messages.input.clipboardPasted,
      });
    } catch {
      setNotice({
        tone: 'warning',
        text: messages.input.clipboardDenied,
      });
      textareaRef.current?.focus();
    }
  }

  function handleClear() {
    onChange('');
    setNotice(null);
    textareaRef.current?.focus();
  }

  function handleApplySample(sampleText: string) {
    onChange(sampleText);
    setNotice(null);
  }

  return (
    <section
      aria-labelledby={`${textareaId}-label`}
      className="ive-panel rounded-2xl p-4 sm:p-5"
    >
      <div className="mb-2.5 flex flex-col gap-1">
        <label
          id={`${textareaId}-label`}
          htmlFor={textareaId}
          className="text-sm font-semibold tracking-wide text-cyan-200 sm:text-base"
        >
          {messages.input.label}
        </label>
        <p id={hintId} className="text-xs leading-relaxed text-slate-300 sm:text-sm">
          {messages.input.hint}
        </p>
      </div>

      <textarea
        ref={textareaRef}
        id={textareaId}
        aria-describedby={hintId}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          if (notice) {
            setNotice(null);
          }
        }}
        placeholder={messages.input.placeholder}
        rows={5}
        spellCheck={false}
        className="w-full resize-y rounded-xl border border-slate-700/90 bg-slate-950/90 px-3.5 py-3 text-base leading-relaxed text-slate-50 placeholder:text-slate-400 transition-colors focus:border-cyan-400"
      />

      {/* アクションボタン行：スマホでは貼り付けボタンを押しやすく大きく配置 */}
      <div className="mt-3 flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={handleClipboardPaste}
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-500 px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-sm shadow-cyan-500/25 transition hover:from-cyan-400 hover:to-indigo-400 active:scale-[0.99] sm:flex-initial"
        >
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
              d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2"
            />
          </svg>
          <span>{messages.input.pasteFromClipboard}</span>
        </button>

        <button
          type="button"
          onClick={handleClear}
          disabled={!value}
          className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-600 bg-slate-900/90 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:border-slate-400 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45"
        >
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
              d="M6 18 18 6M6 6l12 12"
            />
          </svg>
          <span>{messages.input.clear}</span>
        </button>

        {/* 共有パーマリンク（入力テキストを URL フラグメントに埋め込む） */}
        <button
          type="button"
          onClick={() => withShareUrl(copyShareUrl)}
          disabled={!canCreateShareLink}
          className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-fuchsia-400/50 bg-slate-900/90 px-4 py-2.5 text-sm font-medium text-fuchsia-100 transition hover:border-fuchsia-300 hover:bg-fuchsia-950/50 disabled:cursor-not-allowed disabled:opacity-45"
        >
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
              d="M13.19 8.688a4.5 4.5 0 0 1 1.242 7.244l-4.5 4.5a4.5 4.5 0 0 1-6.364-6.364l1.757-1.757m13.35-.622 1.757-1.757a4.5 4.5 0 0 0-6.364-6.364l-4.5 4.5a4.5 4.5 0 0 0 1.242 7.244"
            />
          </svg>
          <span>{messages.share.copyLink}</span>
        </button>

        {canNativeShare && (
          <button
            type="button"
            onClick={() => withShareUrl(shareUrlNatively)}
            disabled={!canCreateShareLink}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-fuchsia-400/50 bg-slate-900/90 px-4 py-2.5 text-sm font-medium text-fuchsia-100 transition hover:border-fuchsia-300 hover:bg-fuchsia-950/50 disabled:cursor-not-allowed disabled:opacity-45"
          >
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
                d="M9 8.25H7.5a2.25 2.25 0 0 0-2.25 2.25v9a2.25 2.25 0 0 0 2.25 2.25h9a2.25 2.25 0 0 0 2.25-2.25v-9a2.25 2.25 0 0 0-2.25-2.25H15m0-3-3-3m0 0-3 3m3-3V15"
              />
            </svg>
            <span>{messages.share.nativeShare}</span>
          </button>
        )}
      </div>

      {/* 共有リンクの注意書き（他人の投稿テキストがそのまま URL に載ることを常に明示する） */}
      <p className="mt-2 text-xs leading-relaxed text-slate-400">
        {messages.share.privacyNote}
        {!shareSupported && (
          <span className="ml-1 text-amber-200">
            {messages.share.createUnsupported}
          </span>
        )}
      </p>

      {/* クリップボード操作フィードバック */}
      {notice && (
        <p
          role="status"
          aria-live="polite"
          className={`mt-2.5 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed sm:text-sm ${
            notice.tone === 'warning'
              ? 'border-amber-400/50 bg-amber-950/50 text-amber-100'
              : 'border-cyan-400/40 bg-cyan-950/40 text-cyan-100'
          }`}
        >
          <span aria-hidden="true" className="mt-0.5 shrink-0">
            {notice.tone === 'warning' ? '⚠' : '✓'}
          </span>
          <span>{notice.text}</span>
        </p>
      )}

      {/* クリップボード書き込み・共有メニューが使えなかった場合の手動コピー欄 */}
      {visibleManualShareUrl && (
        <div className="mt-2 flex flex-col gap-1">
          <label
            htmlFor={manualShareId}
            className="text-xs font-medium text-slate-300"
          >
            {messages.share.manualCopyLabel}
          </label>
          <input
            ref={manualShareRef}
            id={manualShareId}
            type="text"
            readOnly
            value={visibleManualShareUrl}
            onFocus={(event) => event.currentTarget.select()}
            className="w-full rounded-lg border border-slate-700/90 bg-slate-950/90 px-3 py-2 font-mono text-xs text-slate-100 focus:border-cyan-400"
          />
        </div>
      )}

      {/* ワンタップ全年齢サンプルデモ */}
      <div className="mt-4 border-t border-slate-800/90 pt-3.5">
        <p className="mb-2 text-xs font-medium tracking-wide text-slate-300">
          {messages.input.sampleSectionLabel}
        </p>
        <div className="flex flex-wrap gap-2">
          {SAMPLE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleApplySample(preset.text)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-slate-900/90 px-3 py-1.5 text-xs font-medium text-cyan-100 transition hover:border-cyan-400 hover:bg-cyan-950/60"
            >
              <span aria-hidden="true" className="text-cyan-400">
                ▶
              </span>
              <span>{preset.label[locale]}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
