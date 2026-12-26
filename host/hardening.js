// Pure helpers for native-host hardening, kept separate from native-host.js
// (which starts the bridge on import) so they can be unit-tested directly.

import path from "node:path";

// Generous caps: legitimate traffic includes ~768KB base64 audio slices and
// full-page screenshots, so these only trip on a wedged or hostile peer that
// would otherwise grow a buffer without bound.
export const MAX_NATIVE_MESSAGE_BYTES = 32 * 1024 * 1024;
export const MAX_CLIENT_LINE_BYTES = 32 * 1024 * 1024;
// A client_hello is a few dozen bytes; anything bigger is not one.
export const MAX_HELLO_BYTES = 64 * 1024;
// Clients time tool requests out at 60s (tool-runtime.js); keep the routing
// entry a little longer for a late reply, then forget it.
export const REQUEST_TTL_MS = 90_000;

// One path segment that cannot escape its parent: separators and anything
// outside a conservative filename set become "_", and "." / ".." (which
// would survive that filter) fall back. Mirrors the sanitization
// handleWriteTempFile already applied to upload names, so ids the extension
// generates (rec_<random>, session ids) pass through unchanged.
export function safeSegment(value, fallback = "unknown") {
  const cleaned = String(value ?? "")
    .replace(/[^\w.\-]/g, "_")
    .slice(0, 128);
  if (!cleaned || cleaned === "." || cleaned === "..") return fallback;
  return cleaned;
}

// path.join with a containment guarantee, for multi-segment relative paths
// (e.g. audio/NNN.webm). Returns null if the result would leave `base`.
export function containedJoin(base, ...segments) {
  const root = path.resolve(base);
  const target = path.resolve(root, ...segments);
  if (target !== root && !target.startsWith(root + path.sep)) return null;
  return target;
}

// Parse Chrome native-messaging frames (4-byte LE length + JSON). A declared
// length over the cap means the stream is desynced or hostile; there is no
// resync point in this protocol, so report it and let the caller drop the
// connection rather than buffering forever waiting for bytes that may never
// arrive.
export function readNativeMessage(buffer, maxBytes = MAX_NATIVE_MESSAGE_BYTES) {
  const messages = [];
  let offset = 0;
  while (offset + 4 <= buffer.length) {
    const len = buffer.readUInt32LE(offset);
    if (len > maxBytes) {
      return { messages, remainder: Buffer.alloc(0), error: `native message length ${len} exceeds cap ${maxBytes}` };
    }
    if (offset + 4 + len > buffer.length) break;
    const json = buffer.subarray(offset + 4, offset + 4 + len).toString("utf-8");
    try {
      messages.push(JSON.parse(json));
    } catch {
      // skip malformed
    }
    offset += 4 + len;
  }
  return { messages, remainder: buffer.subarray(offset), error: null };
}

// Drop routing entries whose client already timed out (or vanished without
// a close event reaching us), so a wedged extension cannot leak one entry
// per timed-out call for the life of the host.
export function pruneExpiredRequests(map, now = Date.now()) {
  let pruned = 0;
  for (const [id, info] of map) {
    if (info && typeof info.expiresAt === "number" && info.expiresAt <= now) {
      map.delete(id);
      pruned++;
    }
  }
  return pruned;
}
