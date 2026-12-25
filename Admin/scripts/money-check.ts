// The amount to send must be exact: the API rejects a payout that is too small.
// Run: npm test
import assert from "node:assert/strict";
import { formatExact } from "../src/lib/money.ts";

assert.equal(formatExact("1450127834", 6), "1450.127834");
assert.equal(formatExact("1402500000", 6), "1402.50");
assert.equal(formatExact("1450000000", 6), "1450");
assert.equal(formatExact("450100300", 6), "450.1003");
assert.equal(formatExact("1", 6), "0.000001");
assert.equal(formatExact("1000000000000000001", 18), "1.000000000000000001");
console.log("money check passed");
