#!/usr/bin/env python3
"""Where the time and the cost of real orders go, step by step.  Usage: timing.py <copy of vigivela.db>

Give it a copy (with the -wal and -shm files beside it), never the service's own file. Prints numbers only."""
import collections
import datetime
import json
import sqlite3
import sys

db = sqlite3.connect(sys.argv[1])
at = lambda s: datetime.datetime.fromisoformat(s.replace("Z", "+00:00"))
minutes = lambda rows: sum((at(b) - at(a)).total_seconds() for a, b in rows if a and b) / 60

print("orders:", db.execute("SELECT count(*), min(created_at), max(created_at) FROM orders").fetchone())
total = 0.0
for purpose in ("intake", "execute"):
    rows = db.execute("SELECT started_at, ended_at FROM attempts WHERE purpose = ?", (purpose,)).fetchall()
    total += minutes(rows)
    print(f"{purpose}: {len(rows)} calls, {minutes(rows):.1f} min")
for purpose, look in db.execute("SELECT DISTINCT purpose, look FROM role_calls ORDER BY 1, 2").fetchall():
    rows = db.execute("SELECT started_at, ended_at FROM role_calls WHERE purpose = ? AND look = ?", (purpose, look)).fetchall()
    total += minutes(rows)
    model = db.execute("SELECT sum(duration_ms), sum(duration_ms IS NULL), count(*) FROM usage_records WHERE role_call_id IN (SELECT call_id FROM role_calls WHERE purpose = ? AND look = ?)", (purpose, look)).fetchone()
    runs = db.execute("SELECT started_at, ended_at FROM check_runs WHERE role_call_id IN (SELECT call_id FROM role_calls WHERE purpose = ? AND look = ?)", (purpose, look)).fetchall()
    print(f"{purpose}, look {look}: {len(rows)} calls, {minutes(rows):.1f} min; the model {(model[0] or 0) / 60000:.1f} ({model[1]} of {model[2]} runs without a time); commands {minutes(runs):.1f}")
print(f"all: {total:.1f} min")

first, pairs, shorter, both, overlapping = {}, 0, 0.0, 0.0, 0
for order, subject, look, a, b in db.execute("SELECT order_id, subject, look, started_at, ended_at FROM role_calls WHERE purpose = 'judge' AND ended_at IS NOT NULL ORDER BY started_at"):
    if look == 1:
        first[(order, subject)] = (a, b)
    elif (order, subject) in first:
        one, two = minutes([first[(order, subject)]]), minutes([(a, b)])
        pairs, shorter, both = pairs + 1, shorter + min(one, two), both + one + two
        overlapping += at(a) < at(first[(order, subject)][1])
print(f"reviews with two looks: {pairs}, {both:.1f} min in all, the shorter of each pair {shorter:.1f} min, overlapping {overlapping}")

# US dollars per million tokens, as src/core/prices.ts: fresh, write (5 minutes), write (1 hour), read, output.
PRICES = {"claude-opus-5-6": (4, 5, 8, 0.2, 20)}
cost, unknown = collections.Counter(), collections.Counter()
for phase, look, models in db.execute("SELECT u.phase, r.look, u.models FROM usage_records u LEFT JOIN role_calls r ON r.call_id = u.role_call_id"):
    step = f"{phase}, look {look}" if phase == "evaluation" else phase
    if not models:
        unknown[step] += 1
    for m in json.loads(models or "[]"):
        price = PRICES.get(m["model"])
        if price is None:
            unknown[m["model"]] += 1
            continue
        write, long = m["cacheWriteTokens"] or 0, m.get("cacheWriteLongTokens") or 0
        cost[step] += ((m["freshInputTokens"] or 0) * price[0] + (write - long) * price[1] + long * price[2] + (m["cacheReadTokens"] or 0) * price[3] + (m["outputTokens"] or 0) * price[4]) / 1e6
whole = sum(cost.values())
for step, usd in cost.most_common():
    print(f"cost of {step}: {usd:.1f} USD at list prices, {100 * usd / whole:.0f}%")
print(f"cost of all: {whole:.1f} USD; no model or no price: {dict(unknown)}")
