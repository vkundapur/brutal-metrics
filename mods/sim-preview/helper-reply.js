// Pure logic of serve-sim.js's helper reply: no Herdr imports, so it runs under `node --test`.
// A stuck helper can print nothing useful, and then the missing address would surface as "Invalid URL".

export function streamUrlOf(helper) {
  const url = helper?.streamUrl;
  if (typeof url !== "string" || !url) throw new Error("serve-sim gave no stream address. Retrying…");
  return url;
}

// The last JSON line of serve-sim's output. The interactive login shell it runs in
// can print terminal escapes (OSC sequences, such as iTerm2's shell integration)
// on that same line, so they are stripped before matching.
export function replyJson(stdout) {
  const clean = stdout.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "");
  return clean.trim().split("\n").findLast((line) => line.startsWith("{")) ?? "{}";
}

// Runs writes one at a time, in order. A write marked `latest` that has not
// started yet is replaced by the next one, so a drag sends its newest point
// instead of queueing every mouse move behind a slow socket.
export function writeQueue(write, onError = () => {}) {
  let tail = Promise.resolve();
  let waiting = null; // the `latest` write still queued, whose payload can be replaced
  return (payload, latest = false) => {
    if (latest && waiting) {
      waiting.payload = payload;
      return tail;
    }
    const slot = { payload };
    // An ordered write (begin, end, a key) ends the run of moves that may merge.
    waiting = latest ? slot : null;
    tail = tail.then(() => {
      if (waiting === slot) waiting = null;
      return write(slot.payload);
    }).catch(onError);
    return tail;
  };
}

// An exec result as a value, or its last output line as an error: a command that
// exits nonzero (simctl boot or shutdown refused) must not pass for done.
export function checked(r) {
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n").pop() || `exited with ${r.code}`);
  return r;
}
