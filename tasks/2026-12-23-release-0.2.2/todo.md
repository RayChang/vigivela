# Release 0.2.2: two small faults

Agreed by the user on 2026-12-23: small faults go out as 0.2.2 and nothing new comes with them ("小毛病應該只要進 0.2.2 就好吧"), and the specification's sentence is the one put right ("好，開始修這兩個小毛病，規格書照建議改"). Both were found by the evaluator in the live check of 0.2.1. Branch `bugfix/protected-path-case`, from `0d3b88e`.

1. **A write let through by a name of another case.** `writeRefusal` and `withinDeliverables` (`src/engine/registered.ts`) compared without regard to case where the match allows a write, too. On a file system that tells case apart, an order that lists `test/check.ts` could write a protected `Test/check.ts`, and one that lists `docs` could write in `Docs`. A refusal still compares without regard to case; a permission takes two names for one only on a Mac (`foldPath`, as the wall does). The unit test failed on Linux before the change.
   - Left as it is: a Mac volume formatted to tell case apart. The wall and the secrets directory make the same assumption there.
2. **What the baseline calls unread.** The program leaves out a deliverable that a command check applies to; the specification said "no tool criterion reads". The specification, two comments and the evaluator's heading at negotiation now say both. The behaviour did not change.

- [x] Built, unit test red before and green after
- [x] Verifier PASS on `a34fd4b`
- [x] Whole suites at `51b39cd`: Linux 1508 pass, 25 skip, 0 fail, 289.53 s; Mac 1483 pass, 50 skip, 0 fail, 142.92 s; both exit 0
- [x] Release, on the user's word of 2026-12-23 ("好，發佈 0.2.2")
