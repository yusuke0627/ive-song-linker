import '@testing-library/jest-dom/vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import type { TrackDatabase } from '../../src/types/track';
import { buildShareUrl, readShareHash } from '../../src/utils/shareLink';

/** data/seed-tracks.json を読み込んでテスト用 DB を生成する */
function loadSeedDb(): TrackDatabase {
  const seedPath = resolve(process.cwd(), 'data/seed-tracks.json');
  return JSON.parse(readFileSync(seedPath, 'utf8')) as TrackDatabase;
}

/** 現在の URL を指定フラグメント付きに差し替える（ページ遷移なし） */
function setLocationHash(hash: string): void {
  window.history.replaceState(null, '', `/${hash}`);
}

/** 共有テキストから `#s=1.…` フラグメントを作る */
async function shareHashFor(text: string): Promise<string> {
  return new URL(await buildShareUrl(text, 'http://localhost:3000/')).hash;
}

/** 圧縮が効かない決定論的な疑似ランダム漢字列を生成する */
function incompressibleKanji(length: number): string {
  let seed = 12345;
  let result = '';
  for (let i = 0; i < length; i += 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    result += String.fromCharCode(0x4e00 + (seed % 0x5000));
  }
  return result;
}

function getInputTextarea(): HTMLTextAreaElement {
  return screen.getByRole('textbox', {
    name: /曲リスト・Xの投稿を貼り付け/,
  }) as HTMLTextAreaElement;
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
  Reflect.deleteProperty(navigator, 'share');
  vi.unstubAllGlobals();
});

describe('共有パーマリンク (Issue #19)', () => {
  const seedDb = loadSeedDb();

  it('test_copies_share_link_that_reproduces_input_and_results_when_opened', async () => {
    const user = userEvent.setup();
    render(<App initialDb={seedDb} initialLocale="ja" />);

    expect(
      screen.getByText(/リンクには入力したテキストがそのまま含まれます/),
    ).toBeInTheDocument();

    await user.click(getInputTextarea());
    await user.paste('Red fraction\nLight My Fire');
    await user.click(screen.getByRole('button', { name: '共有リンクをコピー' }));

    expect(
      await screen.findByText(/共有リンクをコピーしました/),
    ).toBeInTheDocument();
    const copiedUrl = await navigator.clipboard.readText();
    expect(copiedUrl).toMatch(/^http:\/\/localhost:3000\/#s=1\.[A-Za-z0-9_-]+$/);
    // コピーしただけではアドレスバーは書き換えない
    expect(window.location.hash).toBe('');

    // 別の人がリンクを開いた状態を再現する
    cleanup();
    setLocationHash(new URL(copiedUrl).hash);
    render(<App initialDb={seedDb} initialLocale="ja" />);

    await waitFor(() =>
      expect(getInputTextarea().value).toBe('Red fraction\nLight My Fire'),
    );
    expect(screen.getByTestId('track-card-ive-mell-red-fraction')).toBeInTheDocument();
    expect(screen.getByTestId('track-card-kotoko-light-my-fire')).toBeInTheDocument();
  });

  it('test_keeps_share_hash_after_restore_and_removes_it_on_edit', async () => {
    const user = userEvent.setup();
    setLocationHash(await shareHashFor('Re-sublimity'));
    render(<App initialDb={seedDb} initialLocale="ja" />);

    await waitFor(() => expect(getInputTextarea().value).toBe('Re-sublimity'));
    expect(window.location.hash.startsWith('#s=1.')).toBe(true);

    await user.type(getInputTextarea(), '!');

    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/');
  });

  it('test_removes_share_hash_when_sample_is_applied', async () => {
    const user = userEvent.setup();
    setLocationHash(await shareHashFor('Re-sublimity'));
    render(<App initialDb={seedDb} initialLocale="ja" />);
    await waitFor(() => expect(getInputTextarea().value).toBe('Re-sublimity'));

    await user.click(
      screen.getByRole('button', { name: /Xの雑ポスト（日本語6曲）/ }),
    );

    expect(window.location.hash).toBe('');
  });

  it('test_user_input_during_share_decode_is_not_overwritten', async () => {
    setLocationHash(await shareHashFor('Re-sublimity'));
    render(<App initialDb={seedDb} initialLocale="ja" />);

    // 展開完了前に利用者が入力した場合は、その入力を優先する
    fireEvent.change(getInputTextarea(), { target: { value: '緋色の空' } });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(getInputTextarea().value).toBe('緋色の空');
    expect(window.location.hash).toBe('');
  });

  it('test_loads_new_share_link_on_hashchange_and_overwrites_input', async () => {
    setLocationHash(await shareHashFor('Re-sublimity'));
    render(<App initialDb={seedDb} initialLocale="ja" />);
    await waitFor(() => expect(getInputTextarea().value).toBe('Re-sublimity'));

    const nextHash = await shareHashFor('緋色の空');
    await act(async () => {
      setLocationHash(nextHash);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    await waitFor(() => expect(getInputTextarea().value).toBe('緋色の空'));
  });

  it('test_invalid_share_link_shows_alert_and_clears_hash', async () => {
    setLocationHash('#s=1.____');
    render(<App initialDb={seedDb} initialLocale="ja" />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '共有リンクを読み込めませんでした',
    );
    expect(getInputTextarea().value).toBe('');
    expect(window.location.hash).toBe('');
  });

  it('test_unsupported_browser_cannot_open_or_create_share_links', async () => {
    const hash = await shareHashFor('Re-sublimity');
    vi.stubGlobal('CompressionStream', undefined);
    vi.stubGlobal('DecompressionStream', undefined);
    setLocationHash(hash);

    const user = userEvent.setup();
    render(<App initialDb={seedDb} initialLocale="ja" />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'このブラウザでは共有リンクを開けません',
    );
    expect(getInputTextarea().value).toBe('');
    // 別のブラウザで開き直せるようフラグメントは残す
    expect(window.location.hash).toBe(hash);

    await user.click(getInputTextarea());
    await user.paste('Re-sublimity');
    expect(
      screen.getByRole('button', { name: '共有リンクをコピー' }),
    ).toBeDisabled();
    expect(
      screen.getByText(/このブラウザでは共有リンクを作れません/),
    ).toBeInTheDocument();
  });

  it('test_disables_share_link_button_while_input_is_blank', async () => {
    const user = userEvent.setup();
    render(<App initialDb={seedDb} initialLocale="ja" />);
    const copyButton = screen.getByRole('button', { name: '共有リンクをコピー' });

    expect(copyButton).toBeDisabled();
    await user.click(getInputTextarea());
    await user.paste('   ');
    expect(copyButton).toBeDisabled();
    await user.paste('Re-sublimity');
    expect(copyButton).toBeEnabled();
  });

  it('test_shows_manual_copy_field_when_clipboard_write_fails', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        readText: async () => '',
        writeText: async () => {
          throw new DOMException('Write permission denied', 'NotAllowedError');
        },
      },
    });
    render(<App initialDb={seedDb} initialLocale="ja" />);

    await user.click(getInputTextarea());
    await user.paste('Shooting Star / KOTOKO');
    await user.click(screen.getByRole('button', { name: '共有リンクをコピー' }));

    const manualField = (await screen.findByRole('textbox', {
      name: '共有リンク（手動コピー用）',
    })) as HTMLInputElement;
    expect(manualField).toHaveAttribute('readonly');
    await expect(readShareHash(new URL(manualField.value).hash)).resolves.toEqual({
      kind: 'ok',
      text: 'Shooting Star / KOTOKO',
    });
    expect(screen.getByText(/自動でコピーできませんでした/)).toBeInTheDocument();

    // 入力が変わったら古いリンクの手動コピー欄は消える
    await user.type(getInputTextarea(), '!');
    expect(
      screen.queryByRole('textbox', { name: '共有リンク（手動コピー用）' }),
    ).not.toBeInTheDocument();
  });

  it('test_warns_when_share_url_exceeds_x_link_limit_but_still_copies', async () => {
    const user = userEvent.setup();
    render(<App initialDb={seedDb} initialLocale="ja" />);

    await user.click(getInputTextarea());
    await user.paste(incompressibleKanji(3_000));
    await user.click(screen.getByRole('button', { name: '共有リンクをコピー' }));

    expect(
      await screen.findByText(/X ではリンクとして認識されません/),
    ).toBeInTheDocument();
    const copiedUrl = await navigator.clipboard.readText();
    expect(copiedUrl.length).toBeGreaterThan(4_096);
  });

  it('test_does_not_warn_for_share_url_within_x_link_limit', async () => {
    const user = userEvent.setup();
    render(<App initialDb={seedDb} initialLocale="ja" />);

    await user.click(getInputTextarea());
    await user.paste('Re-sublimity');
    await user.click(screen.getByRole('button', { name: '共有リンクをコピー' }));

    await screen.findByText(/共有リンクをコピーしました/);
    expect(
      screen.queryByText(/X ではリンクとして認識されません/),
    ).not.toBeInTheDocument();
  });

  it('test_shares_link_via_web_share_api_when_available', async () => {
    const shareSpy = vi.fn(async (_data: ShareData) => undefined);
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: shareSpy,
    });
    const user = userEvent.setup();
    render(<App initialDb={seedDb} initialLocale="ja" />);

    await user.click(getInputTextarea());
    await user.paste('Agony');
    await user.click(screen.getByRole('button', { name: '共有' }));

    await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(1));
    const sharedUrl = shareSpy.mock.calls[0]![0].url!;
    await expect(readShareHash(new URL(sharedUrl).hash)).resolves.toEqual({
      kind: 'ok',
      text: 'Agony',
    });
  });

  it('test_ignores_user_cancelled_web_share', async () => {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async () => {
        throw new DOMException('Share canceled', 'AbortError');
      },
    });
    const user = userEvent.setup();
    render(<App initialDb={seedDb} initialLocale="ja" />);

    await user.click(getInputTextarea());
    await user.paste('Agony');
    await user.click(screen.getByRole('button', { name: '共有' }));

    expect(
      screen.queryByRole('textbox', { name: '共有リンク（手動コピー用）' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/共有できませんでした/)).not.toBeInTheDocument();
  });

  it('test_hides_web_share_button_when_api_is_unavailable', () => {
    render(<App initialDb={seedDb} initialLocale="ja" />);

    expect(screen.queryByRole('button', { name: '共有' })).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: '共有リンクをコピー' }),
    ).toBeInTheDocument();
  });

  it('test_renders_share_controls_in_english', () => {
    render(<App initialDb={seedDb} initialLocale="en" />);

    expect(
      screen.getByRole('button', { name: 'Copy share link' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/The link contains your pasted text as-is/),
    ).toBeInTheDocument();
  });
});
