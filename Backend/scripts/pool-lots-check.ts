// Admin Overview: open lots of a pool, grouped by user, biggest holder first.
import { adminPoolLots } from "../src/services/queries.js";
import { U, day, ok, setup } from "./lib/harness.js";

const h = await setup();
const only = (poolKey: "manager" | "liquid" | "lock_1m") => [
    { poolKey, bps: 10_000 },
];
await h.deposit("mgr", 10_000n * U, only("manager"), 0n, day(0));
await h.deposit("alice", 100n * U, only("liquid"), 10_000n * U, day(0));
await h.deposit("bob", 300n * U, only("liquid"), 10_100n * U, day(0));
await h.deposit("alice", 50n * U, only("liquid"), 10_400n * U, day(1));
await h.deposit("bob", 70n * U, only("lock_1m"), 10_450n * U, day(1));

const liquid = await adminPoolLots(h.db, "liquid");
ok(
    liquid.length === 2 && liquid[0].userId === h.bob.id,
    "grouped by user, biggest first",
);
ok(
    liquid[1].lots.length === 2 && liquid[1].totalUsd === 150n * U,
    "a user's lots and total",
);
ok(
    (await adminPoolLots(h.db, "lock_1m")).length === 1,
    "other pools' lots left out",
);
console.log("pool lots ok");
process.exit(0);
