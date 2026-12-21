import { AppState, type AppStateStatus } from 'react-native';

/**
 * Realtime task-sync subscription (Server-Sent Events) for React Native.
 *
 * Server contract:
 *   GET {API}/api/tasks/stream?token=<JWT>   (Bearer header also sent)
 *   event: ready              data: {"updatedAt": <ms>,
 *                                    "notesUpdatedAt"?: <ms>,
 *                                    "countdownsUpdatedAt"?: <ms>,
 *                                    "tagsUpdatedAt"?: <ms>, ...}
 *   event: tasks-updated      data: {"updatedAt": <ms>,
 *                                    "originDeviceId"?: string,
 *                                    "originConnectionId"?: string,
 *                                    "tasks"?: [...]}
 *   event: notes-updated      data: same stamps/origin fields, "notes"?: [...]
 *   event: countdowns-updated data: same, "countdowns"?: [...]
 *   event: tags-updated       data: same, "tags"?: [...] (tag registry)
 * The parser/transport below is event-agnostic; App.tsx routes by type and
 * ignores events whose origin matches this device/connection.
 *
 * Transport, in order of preference:
 *   1. fetch + ReadableStream. Expo SDK 58 replaces the global fetch with
 *      expo/fetch (native), whose Response.body is a real ReadableStream and
 *      which honours AbortSignal — verified against the installed expo
 *      package (src/winter/fetch). This is the normal path.
 *   2. XMLHttpRequest progressive reads. RN's XHR delivers incremental data
 *      (responseText grows, onprogress fires) when a progress/readystatechange
 *      handler is set before send() — verified in RN 0.88's
 *      Libraries/Network/XMLHttpRequest.js. Used if fetch resolves without a
 *      streamable body (e.g. EXPO_PUBLIC_USE_RN_FETCH=1, where fetch is the
 *      whatwg-fetch polyfill and only resolves when the response completes)
 *      or if fetch produces no headers within HEADERS_TIMEOUT_MS.
 *   3. Neither: the caller still polls (see App.tsx, 60s), so sync degrades
 *      to polling instead of breaking.
 *
 * Reconnects use exponential backoff (1s doubling, capped at 30s, plus
 * jitter). While the app is backgrounded the connection is left open (the OS
 * may suspend it anyway) but reconnect attempts back off to at least 5
 * minutes; returning to the foreground reconnects immediately if the stream
 * is down or has been silent too long. A 401/403 stops the subscription and
 * reports via onUnauthorized — retrying a dead token would loop forever.
 */

export interface TasksStreamEvent {
  /** SSE event name, e.g. 'ready' | 'tasks-updated'. */
  type: string;
  /** Parsed JSON when the data payload is JSON, otherwise the raw string. */
  data: unknown;
  /** Raw joined data: lines, exactly as received. */
  rawData: string;
}

export interface TasksStreamOptions {
  /** Full stream URL, including ?token=… if the caller uses query auth. */
  url: string;
  /** Sent as Authorization: Bearer in addition to any query token. */
  token: string;
  onEvent: (event: TasksStreamEvent) => void;
  /** Stream rejected the token (401/403); subscription has stopped. */
  onUnauthorized?: () => void;
}

export interface TasksStreamHandle {
  close: () => void;
}

const MAX_BACKOFF_MS = 30_000;
const BACKGROUND_MIN_BACKOFF_MS = 5 * 60_000;
/** No bytes at all (not even a heartbeat comment) for this long = dead. */
const INACTIVITY_TIMEOUT_MS = 120_000;
/** fetch must produce headers within this window or we fall back to XHR. */
const HEADERS_TIMEOUT_MS = 20_000;
/** Guard against a peer streaming without newlines forever. */
const MAX_BUFFER_CHARS = 1_000_000;

/**
 * Incremental SSE parser: feed arbitrary text chunks (split anywhere,
 * including inside a line or between \r and \n), get complete events out.
 * Follows the SSE spec: ':' lines are comments, data: lines join with '\n',
 * a blank line dispatches, unknown fields are ignored.
 */
export class SseParser {
  private buffer = '';
  private eventType = '';
  private dataLines: string[] = [];
  private seenFirstChunk = false;

  push(chunk: string): TasksStreamEvent[] {
    if (!this.seenFirstChunk) {
      this.seenFirstChunk = true;
      if (chunk.charCodeAt(0) === 0xfeff) chunk = chunk.slice(1); // BOM
    }
    this.buffer += chunk;
    if (this.buffer.length > MAX_BUFFER_CHARS && !this.buffer.includes('\n')) {
      // A peer that never terminates a line: drop the garbage, stay alive.
      this.buffer = '';
      this.eventType = '';
      this.dataLines = [];
      return [];
    }

    const events: TasksStreamEvent[] = [];
    let start = 0;
    for (let i = 0; i < this.buffer.length; i += 1) {
      const ch = this.buffer[i];
      if (ch !== '\n' && ch !== '\r') continue;
      if (ch === '\r' && i === this.buffer.length - 1) break; // may be \r\n split across chunks
      const line = this.buffer.slice(start, i);
      if (ch === '\r' && this.buffer[i + 1] === '\n') i += 1;
      start = i + 1;
      const event = this.handleLine(line);
      if (event) events.push(event);
    }
    this.buffer = this.buffer.slice(start);
    return events;
  }

  private handleLine(line: string): TasksStreamEvent | null {
    if (line === '') {
      // Blank line: dispatch. Per spec, an event with no data is dropped.
      const type = this.eventType || 'message';
      const rawData = this.dataLines.join('\n');
      this.eventType = '';
      this.dataLines = [];
      if (rawData === '') return null;
      let data: unknown = rawData;
      try {
        data = JSON.parse(rawData);
      } catch {
        // Non-JSON payload: hand the caller the raw string.
      }
      return { type, data, rawData };
    }
    if (line.startsWith(':')) return null; // comment / heartbeat
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') this.dataLines.push(value);
    else if (field === 'event') this.eventType = value;
    // id / retry / unknown fields: accepted and ignored.
    return null;
  }
}

/**
 * Incremental UTF-8 decoder for stream chunks that may split a multi-byte
 * character. Written out instead of relying on TextDecoder being present in
 * every RN runtime; the payloads here are tiny.
 */
export class Utf8ChunkDecoder {
  private pending: number[] = [];

  decode(chunk: Uint8Array): string {
    const bytes = this.pending.length ? [...this.pending, ...chunk] : [...chunk];
    this.pending = [];
    let out = '';
    let i = 0;
    while (i < bytes.length) {
      const first = bytes[i];
      let length = 0;
      let codePoint = 0;
      if (first < 0x80) {
        length = 1;
        codePoint = first;
      } else if ((first & 0xe0) === 0xc0) {
        length = 2;
        codePoint = first & 0x1f;
      } else if ((first & 0xf0) === 0xe0) {
        length = 3;
        codePoint = first & 0x0f;
      } else if ((first & 0xf8) === 0xf0) {
        length = 4;
        codePoint = first & 0x07;
      }
      if (length === 0) {
        out += '�';
        i += 1;
        continue;
      }
      if (i + length > bytes.length) {
        // Incomplete sequence at the chunk boundary: keep the tail.
        // (If the bytes are actually invalid, the next chunk resolves it
        // into replacement characters via the continuation check below.)
        this.pending = bytes.slice(i);
        break;
      }
      let valid = true;
      for (let j = 1; j < length; j += 1) {
        const cont = bytes[i + j];
        if ((cont & 0xc0) !== 0x80) {
          valid = false;
          break;
        }
        codePoint = (codePoint << 6) | (cont & 0x3f);
      }
      if (!valid || codePoint > 0x10ffff) {
        out += '�';
        i += 1;
        continue;
      }
      out += String.fromCodePoint(codePoint);
      i += length;
    }
    return out;
  }
}

type Transport = 'fetch' | 'xhr';

export function subscribeTasksStream(options: TasksStreamOptions): TasksStreamHandle {
  const { url, token, onEvent, onUnauthorized } = options;

  let closed = false;
  let attempt = 0;
  let transport: Transport = 'fetch';
  let fetchFailuresBeforeHeaders = 0;
  let connected = false;
  let lastDataAt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  let abortController: AbortController | null = null;
  let xhr: XMLHttpRequest | null = null;
  // Bumped on every (re)connect/teardown so stale async completions from a
  // previous connection can't schedule reconnects for the current one.
  let generation = 0;

  const clearTimers = () => {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (watchdogTimer) clearTimeout(watchdogTimer);
    reconnectTimer = null;
    watchdogTimer = null;
  };

  const teardownConnection = () => {
    generation += 1;
    connected = false;
    if (watchdogTimer) clearTimeout(watchdogTimer);
    watchdogTimer = null;
    if (abortController) {
      try {
        abortController.abort();
      } catch {
        // Already aborted.
      }
      abortController = null;
    }
    if (xhr) {
      const stale = xhr;
      xhr = null;
      stale.onprogress = null;
      stale.onreadystatechange = null;
      stale.onload = null;
      stale.onerror = null;
      stale.onabort = null;
      try {
        stale.abort();
      } catch {
        // Already finished.
      }
    }
  };

  const armWatchdog = (gen: number) => {
    if (watchdogTimer) clearTimeout(watchdogTimer);
    watchdogTimer = setTimeout(() => {
      if (closed || gen !== generation) return;
      // Silent for too long: assume the socket died without an error
      // (common after network switches / doze) and reconnect.
      teardownConnection();
      scheduleReconnect();
    }, INACTIVITY_TIMEOUT_MS);
  };

  const noteData = (gen: number, parser: SseParser, text: string) => {
    lastDataAt = Date.now();
    armWatchdog(gen);
    for (const event of parser.push(text)) {
      if (closed || gen !== generation) return;
      onEvent(event);
    }
  };

  const scheduleReconnect = () => {
    if (closed || reconnectTimer) return;
    attempt += 1;
    let delay = Math.min(MAX_BACKOFF_MS, 250 * 2 ** (attempt - 1));
    delay += Math.floor(Math.random() * 250);
    if (AppState.currentState !== 'active') {
      delay = Math.max(delay, BACKGROUND_MIN_BACKOFF_MS);
    }
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  };

  const failUnauthorized = () => {
    if (closed) return;
    closed = true;
    clearTimers();
    teardownConnection();
    appStateSub.remove();
    onUnauthorized?.();
  };

  const connectFetch = (gen: number) => {
    const parser = new SseParser();
    const decoder = new Utf8ChunkDecoder();
    const controller = new AbortController();
    abortController = controller;

    let headersTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      headersTimer = null;
      if (closed || gen !== generation) return;
      // No headers yet: either a very slow server or a fetch implementation
      // that only resolves at end-of-response (RN polyfill). XHR progressive
      // reads work in both cases, so switch transport permanently.
      transport = 'xhr';
      teardownConnection();
      connect();
    }, HEADERS_TIMEOUT_MS);

    const clearHeadersTimer = () => {
      if (headersTimer) clearTimeout(headersTimer);
      headersTimer = null;
    };

    let gotHeaders = false;
    void (async () => {
      try {
        const res = await fetch(url, {
          method: 'GET',
          headers: {
            Accept: 'text/event-stream',
            Authorization: `Bearer ${token}`,
          },
          signal: controller.signal,
        });
        clearHeadersTimer();
        gotHeaders = true;
        fetchFailuresBeforeHeaders = 0;
        if (closed || gen !== generation) return;
        if (res.status === 401 || res.status === 403) {
          failUnauthorized();
          return;
        }
        if (res.status < 200 || res.status >= 300) {
          throw new Error(`stream ${res.status}`);
        }
        const body = res.body as
          | { getReader?: () => ReadableStreamDefaultReader<Uint8Array> }
          | null
          | undefined;
        if (!body || typeof body.getReader !== 'function') {
          // Headers arrived but no streamable body: XHR can read this.
          transport = 'xhr';
          teardownConnection();
          connect();
          return;
        }
        connected = true;
        attempt = 0;
        lastDataAt = Date.now();
        armWatchdog(gen);
        const reader = body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (closed || gen !== generation) {
            try {
              await reader.cancel();
            } catch {
              // Stream already gone.
            }
            return;
          }
          if (done) break;
          if (value && value.length > 0) {
            const bytes =
              value instanceof Uint8Array ? value : new Uint8Array(value as ArrayBuffer);
            noteData(gen, parser, decoder.decode(bytes));
          }
        }
        // Server closed the stream cleanly: reconnect with backoff.
        if (!closed && gen === generation) {
          teardownConnection();
          scheduleReconnect();
        }
      } catch {
        clearHeadersTimer();
        if (closed || gen !== generation) return;
        teardownConnection();
        if (!gotHeaders) {
          fetchFailuresBeforeHeaders += 1;
          if (fetchFailuresBeforeHeaders >= 2) {
            // fetch itself is failing before any response (unsupported
            // signal/body in this runtime, not just a network blip):
            // XHR progressive reads are the proven RN path.
            transport = 'xhr';
          }
        }
        scheduleReconnect();
      }
    })();
  };

  const connectXhr = (gen: number) => {
    const parser = new SseParser();
    const request = new XMLHttpRequest();
    xhr = request;
    let consumed = 0;
    let statusChecked = false;

    const drain = () => {
      if (closed || gen !== generation) return;
      const text = request.responseText ?? '';
      if (text.length < consumed) consumed = 0; // defensive; should not happen
      if (text.length > consumed) {
        const fresh = text.slice(consumed);
        consumed = text.length;
        noteData(gen, parser, fresh);
      }
      // responseText accumulates for the life of the request; recycle the
      // connection before it grows unboundedly on a long-lived stream.
      if (consumed > MAX_BUFFER_CHARS) {
        teardownConnection();
        attempt = 0;
        connect();
      }
    };

    request.open('GET', url, true);
    request.setRequestHeader('Accept', 'text/event-stream');
    request.setRequestHeader('Authorization', `Bearer ${token}`);
    // Handlers must be set before send() for RN to deliver incremental data.
    request.onprogress = drain;
    request.onreadystatechange = () => {
      if (closed || gen !== generation) return;
      if (!statusChecked && request.readyState >= 2) {
        statusChecked = true;
        if (request.status === 401 || request.status === 403) {
          failUnauthorized();
          return;
        }
        if (request.status < 200 || request.status >= 300) {
          teardownConnection();
          scheduleReconnect();
          return;
        }
        connected = true;
        attempt = 0;
        lastDataAt = Date.now();
        armWatchdog(gen);
      }
      if (request.readyState === 3) drain();
    };
    request.onload = () => {
      if (closed || gen !== generation) return;
      drain();
      teardownConnection();
      scheduleReconnect();
    };
    request.onerror = () => {
      if (closed || gen !== generation) return;
      teardownConnection();
      scheduleReconnect();
    };
    request.onabort = () => {
      // Aborts are initiated by teardownConnection, which bumps generation.
    };
    // Covers a server that accepts the socket but never sends headers;
    // noteData re-arms it on every chunk once data flows.
    armWatchdog(gen);
    request.send();
  };

  const connect = () => {
    if (closed) return;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    generation += 1;
    const gen = generation;
    connected = false;
    if (transport === 'fetch') connectFetch(gen);
    else connectXhr(gen);
  };

  const onAppState = (state: AppStateStatus) => {
    if (closed || state !== 'active') return;
    const stale = connected && Date.now() - lastDataAt > 60_000;
    if (!connected || stale) {
      // Foreground again: don't wait out a background-length backoff, and
      // don't trust a socket that went silent while we were away.
      attempt = 0;
      teardownConnection();
      connect();
    }
  };
  const appStateSub = AppState.addEventListener('change', onAppState);

  connect();

  return {
    close: () => {
      if (closed) return;
      closed = true;
      clearTimers();
      teardownConnection();
      appStateSub.remove();
    },
  };
}
