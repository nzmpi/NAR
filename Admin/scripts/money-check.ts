// Money rules that must match the server: the exact payout, the 10% check.
// Run: npm test
import assert from "node:assert/strict";
import { checkTotal, formatExact } from "../src/lib/money.ts";

assert.equal(formatExact("1450127834", 6), "1450.127834");
assert.equal(formatExact("1402500000", 6), "1402.50");
assert.equal(formatExact("1450000000", 6), "1450");
assert.equal(formatExact("450100300", 6), "450.1003");
assert.equal(formatExact("1", 6), "0.000001");
assert.equal(formatExact("1000000000000000001", 18), "1.000000000000000001");

// Over 10% needs a second look; exactly 10% does not.
const big = (total: string, last: string) => checkTotal(total, last).big;
assert.equal(big("1100", "1000000000"), false);
assert.equal(big("1100.000001", "1000000000"), true);
assert.equal(big("900", "1000000000"), false);
assert.equal(big("899.999999", "1000000000"), true);
assert.equal(big("5000", "0"), false);
assert.equal(big("abc", "1000000000"), false);
assert.equal(checkTotal("800", "1000000000").changePct, -20);
assert.equal(checkTotal("5000", "0").changePct, null);
console.log("money check passed");
