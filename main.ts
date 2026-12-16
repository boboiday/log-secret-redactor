// Log secret redactor: mask API keys, then emails, then card numbers,
// in the brief's exact order, leaving every other byte untouched.
//
// The three passes run on the raw bytes. Every character the patterns
// name is ASCII and the input is valid UTF-8 with no NUL or BOM, so a
// byte at or above 128 is never inside a match and never a word
// character: byte scanning gives the same result as the brief's three
// replace calls on the decoded text, and latin1 in/out preserves the
// non-ASCII bytes exactly.
//
// Keys and emails are scanned by hand, anchored on the one byte each
// match must contain ('_' for a key, '@' for an email), because the
// email pattern as a regex tries its local-part class at almost every
// position and dominates the reference program's CPU. Cards keep a
// regex, which is already fast on digit runs.
const fs = require('node:fs');
const dir = process.env.MAKEFUN_INPUT_DIR || '/input';
const name = fs.readdirSync(dir)[0];
const input = fs.readFileSync(dir + '/' + name);

// Character classes from the brief, as byte tables.
const tok = new Uint8Array(256); // key body: [A-Za-z0-9_-]
const loc = new Uint8Array(256); // email local: [A-Za-z0-9._%+-]
const dom = new Uint8Array(256); // email domain: [A-Za-z0-9.-]
const alp = new Uint8Array(256); // [A-Za-z]
for (let c = 0; c < 128; c++) {
  const al = (c > 64 && c < 91) || (c > 96 && c < 123);
  const di = c > 47 && c < 58;
  if (al) alp[c] = 1;
  if (al || di || c === 95 || c === 45) tok[c] = 1;
  if (al || di || c === 46 || c === 95 || c === 37 || c === 43 || c === 45) loc[c] = 1;
  if (al || di || c === 46 || c === 45) dom[c] = 1;
}

// Pass 1: /(sk|pk|mfk)_[A-Za-z0-9_-]{12,}/g -> [KEY]
// A match's '_' sits right after its prefix, so searching for '_'
// finds every candidate; the leftmost valid one wins and scanning
// resumes after its greedy body. A body shorter than 12 cannot hide
// a later match either: any inner prefix's body is a suffix of it.
function keyPass(b) {
  const n = b.length;
  const out = Buffer.allocUnsafe(n); // [KEY] is shorter than any match
  let last = 0, i = 0, w = 0, found = false;
  while ((i = b.indexOf(95, i)) >= 0) {
    let start = -1;
    if (i >= 2 && b[i - 1] === 107 && (b[i - 2] === 115 || b[i - 2] === 112)) start = i - 2;
    else if (i >= 3 && b[i - 3] === 109 && b[i - 2] === 102 && b[i - 1] === 107) start = i - 3;
    if (start < last) { i++; continue; }
    let j = i + 1;
    while (j < n && tok[b[j]]) j++;
    if (j - i - 1 >= 12) {
      found = true;
      w += b.copy(out, w, last, start);
      out[w] = 91; out[w + 1] = 75; out[w + 2] = 69; out[w + 3] = 89; out[w + 4] = 93;
      w += 5;
      last = j; i = j;
    } else i = j;
  }
  if (!found) return b;
  w += b.copy(out, w, last);
  return out.subarray(0, w);
}

// Pass 2: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g -> [EMAIL]
// For each '@', the local part is the maximal run of local characters
// before it (bounded by the previous match, whose ']' is no local
// character). The domain is the maximal run after it; regex
// backtracking picks the rightmost dot in that run that has at least
// two letters after it and at least one domain character before it,
// and the match ends after those letters. A failed '@' cannot start
// a match with a shorter local part, and the next match needs a
// later '@', so scanning jumps past the failed domain run.
function emailPass(b) {
  const n = b.length;
  // [EMAIL] beats the shortest match (a@b.co) by one byte, and matches
  // never overlap, so the output grows by at most n/6.
  const out = Buffer.allocUnsafe(n + ((n / 6) | 0) + 8);
  let last = 0, i = 0, w = 0, found = false;
  while ((i = b.indexOf(64, i)) >= 0) {
    const at = i;
    let s = at;
    while (s > last && loc[b[s - 1]]) s--;
    if (s === at) { i = at + 1; continue; }
    let d = at + 1;
    while (d < n && dom[b[d]]) d++;
    let end = -1;
    for (let p = d - 1; p >= at + 2; p--) {
      if (b[p] === 46 && alp[b[p + 1]] && alp[b[p + 2]]) {
        let e = p + 3;
        while (e < n && alp[b[e]]) e++;
        end = e;
        break;
      }
    }
    if (end > 0) {
      found = true;
      w += b.copy(out, w, last, s);
      out[w] = 91; out[w + 1] = 69; out[w + 2] = 77; out[w + 3] = 65;
      out[w + 4] = 73; out[w + 5] = 76; out[w + 6] = 93;
      w += 7;
      last = end; i = end;
    } else i = d > at + 1 ? d : at + 1;
  }
  if (!found) return b;
  w += b.copy(out, w, last);
  return out.subarray(0, w);
}

// Pass 3: cards, on the text the first two passes produced, so a card
// glued to a masked email still counts (']' before a digit is a word
// boundary). latin1 keeps every non-ASCII byte as one character that
// is not a word character, exactly as the decoded text reads.
const redacted = emailPass(keyPass(input));
fs.writeFileSync(
  (process.env.MAKEFUN_OUTPUT_DIR || '/output') + '/' + name.slice(0, -3) + '.out',
  redacted.toString('latin1').replace(/\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}(?![A-Za-z0-9_])/g, '[CARD]'),
  'latin1'
);
