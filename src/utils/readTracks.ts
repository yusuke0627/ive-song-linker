import { useCallback, useEffect, useRef, useState } from 'react';

/** ブラウザの localStorage に保存する既読楽曲リストのバージョン付きキー */
export const READ_TRACKS_STORAGE_KEY = 'ive-song-linker:read-tracks:v1';

/** localStorage 互換の最小インターフェース（テストやフォールバック注入用） */
export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** 未特定候補テキストから既読管理用の正規化キーを生成する */
export function buildUnmatchedReadKey(text: string): string {
  const normalized = text
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  return `unmatched:${normalized}`;
}

/** 利用可能な Storage インスタンスを安全に取得する（例外や未定義時は null を返す） */
function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) {
    return storage;
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return globalThis.localStorage ?? null;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * localStorage から既読キー集合を安全に読み込む。
 * ストレージ利用不可・破損 JSON・不正データ型でもクラッシュせず空の Set を返す。
 */
export function loadReadTracks(storage?: StorageLike | null): Set<string> {
  const resolved = resolveStorage(storage);
  if (!resolved) {
    return new Set();
  }

  try {
    const raw = resolved.getItem(READ_TRACKS_STORAGE_KEY);
    if (!raw) {
      return new Set();
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return new Set();
    }
    const keys = new Set<string>();
    for (const item of parsed) {
      if (typeof item === 'string' && item.trim().length > 0) {
        keys.add(item);
      }
    }
    return keys;
  } catch {
    return new Set();
  }
}

/**
 * 既読キー集合を localStorage へ安全に永続化する。
 * 空集合の場合はキーを削除してストレージをクリーンに保つ。
 * 容量超過やセキュリティ制限等で書き込めない場合は false を返し、例外を送出しない。
 */
export function saveReadTracks(
  keys: ReadonlySet<string>,
  storage?: StorageLike | null,
): boolean {
  const resolved = resolveStorage(storage);
  if (!resolved) {
    return false;
  }

  try {
    if (keys.size === 0) {
      resolved.removeItem(READ_TRACKS_STORAGE_KEY);
    } else {
      resolved.setItem(
        READ_TRACKS_STORAGE_KEY,
        JSON.stringify(Array.from(keys)),
      );
    }
    return true;
  } catch {
    return false;
  }
}

export interface UseReadTracksResult {
  /** 指定キーが既読（チェック済み）かどうかを返す */
  isRead: (key: string) => boolean;
  /** 指定キーを既読として記録する（すでに既読なら何もしない） */
  markRead: (key: string) => void;
  /** 指定キーの既読／未読状態を切り替える */
  toggleRead: (key: string) => void;
  /** すべての既読マークを一括解除する */
  clearAllRead: () => void;
  /** 現在保存されている既読件数 */
  readCount: number;
}

/**
 * 楽曲・未特定候補の既読状態を管理し、localStorage と同期する React フック。
 * localStorage が使えない環境でもインメモリ状態として安全に動作する。
 */
export function useReadTracks(
  storage?: StorageLike | null,
): UseReadTracksResult {
  const [readKeys, setReadKeys] = useState<ReadonlySet<string>>(() =>
    loadReadTracks(storage),
  );
  // 初期マウントや他タブからの同期受信時に不要な書き戻しを行わないためのフラグ
  const shouldPersistRef = useRef(false);

  useEffect(() => {
    if (!shouldPersistRef.current) {
      return;
    }
    shouldPersistRef.current = false;
    saveReadTracks(readKeys, storage);
  }, [readKeys, storage]);

  // デフォルトの window.localStorage 使用時は別タブでの更新も自動で反映する
  useEffect(() => {
    if (storage !== undefined || typeof window === 'undefined') {
      return;
    }

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== READ_TRACKS_STORAGE_KEY) {
        return;
      }
      shouldPersistRef.current = false;
      setReadKeys(loadReadTracks());
    };

    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('storage', handleStorage);
    };
  }, [storage]);

  const isRead = useCallback(
    (key: string): boolean => readKeys.has(key),
    [readKeys],
  );

  const markRead = useCallback((key: string): void => {
    if (!key) {
      return;
    }
    setReadKeys((prev) => {
      if (prev.has(key)) {
        return prev;
      }
      shouldPersistRef.current = true;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);

  const toggleRead = useCallback((key: string): void => {
    if (!key) {
      return;
    }
    shouldPersistRef.current = true;
    setReadKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, []);

  const clearAllRead = useCallback((): void => {
    setReadKeys((prev) => {
      if (prev.size === 0) {
        return prev;
      }
      shouldPersistRef.current = true;
      return new Set();
    });
  }, []);

  return {
    isRead,
    markRead,
    toggleRead,
    clearAllRead,
    readCount: readKeys.size,
  };
}
