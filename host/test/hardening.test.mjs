import assert from "node:assert/strict";
import path from "node:path";
import {
  safeSegment,
  containedJoin,
  readNativeMessage,
  pruneExpiredRequests,
  MAX_NATIVE_MESSAGE_BYTES
} from "../hardening.js";

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

console.log("\nNative-host hardening\n");

check("extension-generated ids pass through unchanged", () => {
  assert.equal(safeSegment("rec_abc123XYZ"), "rec_abc123XYZ");
  assert.equal(safeSegment("session-2026.01"), "session-2026.01");
});

check("traversal segments cannot escape", () => {
  assert.equal(safeSegment("../../evil"), ".._.._evil");
  assert.equal(safeSegment(".."), "unknown");
  assert.equal(safeSegment("."), "unknown");
  assert.equal(safeSegment("/etc/passwd"), "_etc_passwd");
  assert.equal(safeSegment("a/b\\c"), "a_b_c");
  assert.equal(safeSegment(""), "unknown");
  assert.equal(safeSegment(undefined), "unknown");
  assert.equal(safeSegment(null, "v0"), "v0");
});

check("containedJoin allows nested paths, rejects escapes", () => {
  const base = path.join(path.sep, "tmp", "recordings", "rec_1");
  assert.equal(containedJoin(base, "audio/001.webm"), path.join(base, "audio", "001.webm"));
  assert.equal(containedJoin(base, "../../evil"), null);
  assert.equal(containedJoin(base, "/etc/passwd"), null);
  assert.equal(containedJoin(base, "audio/../../evil"), null);
});

function frame(obj) {
  const json = Buffer.from(JSON.stringify(obj), "utf-8");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(json.length, 0);
  return Buffer.concat([header, json]);
}

check("readNativeMessage parses frames and keeps the remainder", () => {
  const a = frame({ type: "heartbeat" });
  const b = frame({ id: 1 });
  const { messages, remainder, error } = readNativeMessage(Buffer.concat([a, b.subarray(0, 3)]));
  assert.equal(error, null);
  assert.deepEqual(messages, [{ type: "heartbeat" }]);
  assert.equal(remainder.length, 3);
});

check("oversized declared length is an error, not an endless buffer", () => {
  const header = Buffer.alloc(4);
  header.writeUInt32LE(MAX_NATIVE_MESSAGE_BYTES + 1, 0);
  const { messages, error } = readNativeMessage(header);
  assert.deepEqual(messages, []);
  assert.match(error, /exceeds cap/);
});

check("pruneExpiredRequests drops only expired entries", () => {
  const map = new Map([
    ["a", { expiresAt: 100 }],
    ["b", { expiresAt: 10_000 }],
    ["c", {}]
  ]);
  assert.equal(pruneExpiredRequests(map, 1_000), 1);
  assert.deepEqual([...map.keys()], ["b", "c"]);
});

console.log(`\n${passed}/${passed} passed\n`);
