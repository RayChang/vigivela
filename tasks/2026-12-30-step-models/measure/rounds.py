#!/usr/bin/env python3
"""What a lighter model for the work may cost in rounds before it stops paying.  Usage: rounds.py <copy of vigivela.db>

Compares at list prices: half the price for an order's first attempt, against one more attempt by the model of today with
its review. Prints numbers only."""
import collections
import json
import sqlite3
import sys

db = sqlite3.connect(sys.argv[1])
FRESH, WRITE, WRITE_LONG, READ, OUTPUT = 4, 5, 8, 0.2, 20  # claude-opus-5-6, US dollars per million tokens (src/core/prices.ts)
cost, calls = collections.Counter(), collections.Counter()
for phase, models in db.execute("SELECT phase, models FROM usage_records WHERE models IS NOT NULL"):
    calls[phase] += 1
    for m in json.loads(models):
        write, long = m["cacheWriteTokens"] or 0, m.get("cacheWriteLongTokens") or 0
        cost[phase] += ((m["freshInputTokens"] or 0) * FRESH + (write - long) * WRITE + long * WRITE_LONG + (m["cacheReadTokens"] or 0) * READ + (m["outputTokens"] or 0) * OUTPUT) / 1e6
reviews = db.execute("SELECT count(DISTINCT subject) FROM role_calls WHERE purpose = 'judge'").fetchone()[0]
first, again, review = cost["execution"] / calls["execution"], cost["retry"] / calls["retry"], cost["evaluation"] / reviews
print(f"a first attempt: {first:.2f} USD ({calls['execution']} with a count), a later one: {again:.2f} ({calls['retry']}), the looks of one review: {review:.2f} ({reviews} reviews)")
print(f"half the price of a first attempt saves {first / 2:.2f}; one more round costs {again + review:.2f}")
print(f"it pays while fewer than {100 * (first / 2) / (again + review):.0f} of 100 orders need one more round because of it")
sent = db.execute("SELECT count(*) FROM (SELECT order_id FROM attempts WHERE purpose = 'execute' GROUP BY order_id HAVING count(*) > 1)").fetchone()[0]
worked = db.execute("SELECT count(DISTINCT order_id) FROM attempts WHERE purpose = 'execute'").fetchone()[0]
print(f"orders with more than one attempt today: {sent} of {worked}")
