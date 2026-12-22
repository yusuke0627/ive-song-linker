import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  READ_TRACKS_STORAGE_KEY,
  buildUnmatchedReadKey,
  loadReadTracks,
  saveReadTracks,
  useReadTracks,
  type StorageLike,
} from '../../src/utils/readTracks';

describe('readTracks storage utilities', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('test_build_unmatched_read_key_normalizes_whitespace_case_and_width', () => {
    expect(buildUnmatchedReadKey('  幻のI’veソング  ')).toBe(
      buildUnmatchedReadKey('幻のI’veソング'),
    );
    expect(buildUnmatchedReadKey('ＡＢＣ   Demo\tSong')).toBe(
      'unmatched:abc demo song',
    );
    expect(buildUnmatchedReadKey('Unknown Track')).toBe(
      'unmatched:unknown track',
    );
  });

  it('test_load_and_save_read_tracks_roundtrip_and_remove_on_empty', () => {
    expect(loadReadTracks().size).toBe(0);

    const saved = saveReadTracks(new Set(['track-1', 'unmatched:demo']));
    expect(saved).toBe(true);

    const raw = window.localStorage.getItem(READ_TRACKS_STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw!)).toEqual(['track-1', 'unmatched:demo']);

    const loaded = loadReadTracks();
    expect(Array.from(loaded)).toEqual(['track-1', 'unmatched:demo']);

    // 空集合を保存したらキーを削除して localStorage をクリーンに保つこと
    const cleared = saveReadTracks(new Set());
    expect(cleared).toBe(true);
    expect(window.localStorage.getItem(READ_TRACKS_STORAGE_KEY)).toBeNull();
  });

  it('test_load_read_tracks_handles_corrupt_json_and_invalid_shapes_safely', () => {
    window.localStorage.setItem(READ_TRACKS_STORAGE_KEY, '{broken json');
    expect(loadReadTracks().size).toBe(0);

    window.localStorage.setItem(
      READ_TRACKS_STORAGE_KEY,
      JSON.stringify({ not: 'an array' }),
    );
    expect(loadReadTracks().size).toBe(0);

    window.localStorage.setItem(
      READ_TRACKS_STORAGE_KEY,
      JSON.stringify(['valid-id', 123, null, '', '   ', 'valid-id']),
    );
    expect(Array.from(loadReadTracks())).toEqual(['valid-id']);
  });

  it('test_handles_null_or_throwing_storage_without_crashing', () => {
    expect(loadReadTracks(null).size).toBe(0);
    expect(saveReadTracks(new Set(['track-1']), null)).toBe(false);

    const brokenStorage: StorageLike = {
      getItem: () => {
        throw new DOMException('SecurityError', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      },
      removeItem: () => {
        throw new DOMException('SecurityError', 'SecurityError');
      },
    };

    expect(loadReadTracks(brokenStorage).size).toBe(0);
    expect(saveReadTracks(new Set(['track-1']), brokenStorage)).toBe(false);
    expect(saveReadTracks(new Set(), brokenStorage)).toBe(false);
  });

  it('test_handles_window_localStorage_getter_throwing_security_error', () => {
    const spy = vi
      .spyOn(window, 'localStorage', 'get')
      .mockImplementation(() => {
        throw new DOMException('Access denied', 'SecurityError');
      });

    expect(loadReadTracks().size).toBe(0);
    expect(saveReadTracks(new Set(['track-1']))).toBe(false);

    const { result } = renderHook(() => useReadTracks());
    expect(result.current.readCount).toBe(0);

    // localStorage が例外を投げてもインメモリで既読・トグル・リセットが動作すること
    act(() => {
      result.current.markRead('track-1');
    });
    expect(result.current.isRead('track-1')).toBe(true);
    expect(result.current.readCount).toBe(1);

    act(() => {
      result.current.toggleRead('track-1');
    });
    expect(result.current.isRead('track-1')).toBe(false);
    expect(result.current.readCount).toBe(0);

    spy.mockRestore();
  });

  it('test_use_read_tracks_hook_persists_and_supports_mark_toggle_clear', () => {
    const { result, unmount } = renderHook(() => useReadTracks());

    expect(result.current.readCount).toBe(0);
    expect(result.current.isRead('track-a')).toBe(false);

    act(() => {
      result.current.markRead('track-a');
      result.current.markRead('track-b');
      // 重複 markRead でも件数が増えないこと
      result.current.markRead('track-a');
    });

    expect(result.current.readCount).toBe(2);
    expect(result.current.isRead('track-a')).toBe(true);
    expect(result.current.isRead('track-b')).toBe(true);

    // 再マウント相当で localStorage から復元されること
    unmount();
    const restored = renderHook(() => useReadTracks());
    expect(restored.result.current.readCount).toBe(2);
    expect(restored.result.current.isRead('track-a')).toBe(true);

    // 個別トグルで未読に戻せること
    act(() => {
      restored.result.current.toggleRead('track-a');
    });
    expect(restored.result.current.isRead('track-a')).toBe(false);
    expect(restored.result.current.readCount).toBe(1);

    // 全件リセットで localStorage もクリアされること
    act(() => {
      restored.result.current.clearAllRead();
    });
    expect(restored.result.current.readCount).toBe(0);
    expect(window.localStorage.getItem(READ_TRACKS_STORAGE_KEY)).toBeNull();
  });
});
