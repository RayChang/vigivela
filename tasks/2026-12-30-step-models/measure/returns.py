#!/usr/bin/env python3
"""How often work was sent back, and how the attempts after it fared.  Usage: returns.py <copy of vigivela.db>

Prints numbers only. A review counts as failed where one of its points failed."""
import collections
import sqlite3
import sys

db = sqlite3.connect(sys.argv[1])
reviews = collections.defaultdict(list)
for review, order in db.execute("SELECT review_id, order_id FROM reviews ORDER BY revision, sequence"):
    failed = [c for (c,) in db.execute("SELECT criterion_id FROM criterion_results WHERE review_id = ? AND result = 'fail' ORDER BY criterion_id", (review,))]
    reviews[order].append(failed)
first_good, never, same = collections.Counter(), 0, 0
for seen in reviews.values():
    good = next((n for n, failed in enumerate(seen) if not failed), None)
    if good is None:
        never += 1
    else:
        first_good[good] += 1
    same += sum(1 for a, b in zip(seen, seen[1:]) if a and a == b)
print("orders with a review:", len(reviews), "| reviews:", sum(map(len, reviews.values())), "| failed:", sum(bool(f) for s in reviews.values() for f in s))
for n in sorted(first_good):
    print(f"passed after {n} failed review(s): {first_good[n]} order(s)")
print("no review without a failure:", never)
print("reviews that failed the very points of the one before:", same)
