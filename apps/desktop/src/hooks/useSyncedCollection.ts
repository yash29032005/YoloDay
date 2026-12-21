import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError, getConnectionId, storage, type CollectionSnapshot,
} from '../api';
import type { Phase } from '../types';

export function useSyncedCollection<T>(opts: {
  /** Singular label for toasts, e.g. "Note". */
  label: string;
  initial: T[];
  getCachedUpdatedAt: () => number | null;
  setCachedUpdatedAt: (updatedAt: number | null) => void;
  persist: (items: T[]) => void;
  pull: (token: string) => Promise<CollectionSnapshot<T>>;
  push: (token: string, items: T[], updatedAtMs: number) => Promise<CollectionSnapshot<T>>;
  itemUpdatedAt: (item: T) => number;
  token: string | null;
  phase: Phase;
  onAuthError: () => void;
  onError: (message: string) => void;
}) {
  const [items, setItems] = useState<T[]>(opts.initial);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const tokenRef = useRef(opts.token);
  tokenRef.current = opts.token;
  const phaseRef = useRef(opts.phase);
  phaseRef.current = opts.phase;
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const lastUpdatedAt = useRef<number | null>(opts.getCachedUpdatedAt());
  const remoteSignature = useRef<string | null>(null);
  const lastSignature = useRef(JSON.stringify(opts.initial));
  const dirty = useRef(false);
  const editVersion = useRef(0);
  const hydrated = useRef(false);
  const sessionFor = useRef<string | null>(null);
  const pushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pushInFlight = useRef(false);
  const pullInFlight = useRef<Promise<void> | null>(null);
  const pullQueued = useRef(false);
  const pendingRemote = useRef(false);
  const errorToasted = useRef(false);
  const suppressPersist = useRef(false);
  // Client edit timestamp sent as the push updatedAt (last-write-wins):
  // an intervening newer write on another device then conflicts instead
  const lastEditAt = useRef(
    opts.initial.reduce((max, item) => Math.max(max, opts.itemUpdatedAt(item)), 0),
  );

  const recordUpdatedAt = useCallback((updatedAt: number | null) => {
    if (updatedAt == null) return;
    if (lastUpdatedAt.current == null || updatedAt > lastUpdatedAt.current) {
      lastUpdatedAt.current = updatedAt;
      optsRef.current.setCachedUpdatedAt(updatedAt);
    }
  }, []);

  const adopt = useCallback((next: T[]) => {
    const signature = JSON.stringify(next);
    if (signature === JSON.stringify(itemsRef.current)) return;
    remoteSignature.current = signature;
    optsRef.current.persist(next);
    setItems(next);
  }, []);

  // Apply a server snapshot. False when stale or deferred (unsynced edits).
  const applySnapshot = useCallback(
    (snapshot: CollectionSnapshot<T>): boolean => {
      if (!snapshot.itemsIncluded) return false;
      if (
        snapshot.updatedAt != null &&
        lastUpdatedAt.current != null &&
        snapshot.updatedAt <= lastUpdatedAt.current
      ) {
        return false;
      }
      if (dirty.current) {
        pendingRemote.current = true;
        return false;
      }
      recordUpdatedAt(snapshot.updatedAt);
      adopt(snapshot.items);
      return true;
    },
    [adopt, recordUpdatedAt],
  );

  const pull = useCallback(async (): Promise<void> => {
    if (pullInFlight.current) {
      pullQueued.current = true;
      return pullInFlight.current;
    }
    const run = (async () => {
      do {
        pullQueued.current = false;
        const currentToken = tokenRef.current;
        if (!currentToken || phaseRef.current !== 'ready' || !hydrated.current) return;
        try {
          const snapshot = await optsRef.current.pull(currentToken);
          if (tokenRef.current !== currentToken) return;
          if (
            snapshot.items.length === 0 &&
            itemsRef.current.length > 0 &&
            lastUpdatedAt.current == null &&
            !dirty.current
          ) {
            dirty.current = true;
            await pushNowRef.current();
          } else {
            applySnapshot(snapshot);
          }
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) optsRef.current.onAuthError();
          // Offline: cache stays; the fallback poll retries.
        }
      } while (pullQueued.current);
    })();
    pullInFlight.current = run;
    try {
      await run;
    } finally {
      if (pullInFlight.current === run) pullInFlight.current = null;
    }
  }, [applySnapshot]);

  const pushNow = useCallback(async (): Promise<boolean> => {
    const currentToken = tokenRef.current;
    if (!currentToken || phaseRef.current !== 'ready' || !dirty.current) return false;
    if (pushInFlight.current) return false;
    pushInFlight.current = true;
    try {
      while (dirty.current) {
        const versionAtStart = editVersion.current;
        const snapshot = await optsRef.current.push(
          currentToken,
          itemsRef.current,
          Math.max(lastEditAt.current || Date.now(), (lastUpdatedAt.current ?? 0) + 1),
        );
        if (tokenRef.current !== currentToken) return false;
        recordUpdatedAt(snapshot.updatedAt);
        if (snapshot.conflict) {
          if (editVersion.current !== versionAtStart) continue; // re-push newer edits on the new base
          dirty.current = false;
          if (snapshot.itemsIncluded) adopt(snapshot.items);
          else void pull();
          optsRef.current.onError(
            `${optsRef.current.label} updated elsewhere.`,
          );
        } else if (editVersion.current === versionAtStart) {
          dirty.current = false;
          if (snapshot.itemsIncluded) adopt(snapshot.items);
        }
      }
      errorToasted.current = false;
      if (pendingRemote.current) {
        pendingRemote.current = false;
        void pull();
      }
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        optsRef.current.onAuthError();
      } else if (!errorToasted.current) {
        errorToasted.current = true;
        optsRef.current.onError(
          `${optsRef.current.label}s sync failed. Saved locally.`,
        );
      }
      return false;
    } finally {
      pushInFlight.current = false;
    }
  }, [adopt, pull, recordUpdatedAt]);
  const pushNowRef = useRef(pushNow);
  pushNowRef.current = pushNow;

  // Load on sign-in (once per token). Server wins when it has items or a
  // newer empty list; a never-synced local cache seeds the server.
  useEffect(() => {
    if (opts.phase !== 'ready' || !opts.token) return;
    if (sessionFor.current === opts.token) return;
    sessionFor.current = opts.token;
    const currentToken = opts.token;
    (async () => {
      try {
        const snapshot = await optsRef.current.pull(currentToken);
        if (tokenRef.current !== currentToken) return;
        const lastKnown = lastUpdatedAt.current;
        const local = itemsRef.current;
        if (
          snapshot.itemsIncluded &&
          snapshot.updatedAt != null &&
          lastKnown != null &&
          snapshot.updatedAt <= lastKnown &&
          local.length > 0 &&
          JSON.stringify(local) !== JSON.stringify(snapshot.items)
        ) {
          // Unsynced local edits from before a restart: push them; the
          // conflict check protects anything newer on the server.
          dirty.current = true;
          await pushNowRef.current();
        } else if (
          snapshot.items.length > 0 ||
          (snapshot.updatedAt != null && lastKnown != null && snapshot.updatedAt > lastKnown)
        ) {
          applySnapshot(snapshot);
        } else if (local.length > 0) {
          dirty.current = true;
          await pushNowRef.current();
        } else {
          recordUpdatedAt(snapshot.updatedAt);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          optsRef.current.onAuthError();
        } else if (itemsRef.current.length === 0) {
          optsRef.current.onError(
            `Couldn't load ${optsRef.current.label.toLowerCase()}s.`,
          );
        }
        // Offline with a cache: it stays; poll pulls/seeds later.
      } finally {
        if (tokenRef.current === currentToken) {
          hydrated.current = true;
          if (dirty.current) void pushNowRef.current();
        }
      }
    })();
  }, [opts.phase, opts.token, applySnapshot, recordUpdatedAt]);

  // Persist locally + debounced push, like tasks.
  useEffect(() => {
    const signature = JSON.stringify(items);
    if (suppressPersist.current && items.length === 0) {
      suppressPersist.current = false;
      lastSignature.current = signature;
      return;
    }
    optsRef.current.persist(items);
    if (remoteSignature.current !== null && signature === remoteSignature.current) {
      remoteSignature.current = null;
      lastSignature.current = signature;
      return;
    }
    remoteSignature.current = null;
    if (signature === lastSignature.current) return;
    lastSignature.current = signature;
    editVersion.current += 1;
    lastEditAt.current = Date.now();
    dirty.current = true;
    if (opts.phase !== 'ready' || !opts.token || !hydrated.current) return;
    if (pushTimer.current) clearTimeout(pushTimer.current);
    pushTimer.current = setTimeout(() => void pushNowRef.current(), 300);
  }, [items, opts.phase, opts.token]);

  const applyRemote = useCallback(
    (snapshot: CollectionSnapshot<T> | null) => {
      if (!snapshot || !hydrated.current) return;
      if (
        snapshot.originConnectionId
          ? snapshot.originConnectionId === getConnectionId()
          : snapshot.originDeviceId === storage.getDeviceId()
      ) {
        recordUpdatedAt(snapshot.updatedAt); // our own echo
        return;
      }
      if (snapshot.itemsIncluded) applySnapshot(snapshot);
      else void pull();
    },
    [applySnapshot, pull, recordUpdatedAt],
  );

  const syncNow = useCallback(() => {
    if (!hydrated.current) return;
    if (dirty.current) void pushNowRef.current();
    else void pull();
  }, [pull]);

  const clear = useCallback(() => {
    if (pushTimer.current) clearTimeout(pushTimer.current);
    dirty.current = false;
    pendingRemote.current = false;
    remoteSignature.current = null;
    lastUpdatedAt.current = null;
    hydrated.current = false;
    sessionFor.current = null;
    errorToasted.current = false;
    lastEditAt.current = 0;
    editVersion.current += 1;
    suppressPersist.current = true;
    lastSignature.current = '[]';
    setItems([]);
  }, []);

  const knownUpdatedAt = useCallback(() => lastUpdatedAt.current, []);

  return { items, setItems, applyRemote, pull, syncNow, clear, knownUpdatedAt };
}
