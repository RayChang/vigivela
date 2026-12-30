// Database migrations, applied in order and tracked with SQLite's user_version.
// A migration that has shipped is immutable: add a new one instead.
// The order states listed here match ORDER_STATES in core/contracts.ts.

export interface Migration {
  version: number;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE projects (
        project_id TEXT PRIMARY KEY,
        root TEXT NOT NULL UNIQUE,
        executor TEXT,
        allowed_capabilities TEXT NOT NULL DEFAULT '[]',
        budget TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE project_sources (
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        kind TEXT NOT NULL CHECK (kind IN ('instructions', 'knowledge', 'skill')),
        path TEXT NOT NULL,
        name TEXT,
        digest TEXT NOT NULL,
        origin TEXT NOT NULL CHECK (origin IN ('discovered', 'added')),
        confirmed_at TEXT NOT NULL,
        PRIMARY KEY (project_id, path)
      );

      CREATE TABLE orders (
        order_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        revision INTEGER NOT NULL CHECK (revision >= 1),
        state_version INTEGER NOT NULL CHECK (state_version >= 1),
        state TEXT NOT NULL CHECK (state IN (
          'received', 'draft', 'waiting_for_person', 'queued', 'running', 'review',
          'waiting_for_executor', 'waiting_for_retry', 'blocked', 'closed'
        )),
        source_kind TEXT NOT NULL,
        source_interface TEXT NOT NULL,
        requester TEXT,
        original_request TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX orders_by_project ON orders (project_id, created_at);

      CREATE TABLE client_requests (
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        request_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        params_digest TEXT NOT NULL,
        response TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (project_id, request_id)
      );
    `,
  },
  {
    // Phase 2: the order engine. Approved revisions, authorizations, evidence,
    // usage and reports are append-only records; orders keep the current state.
    version: 2,
    sql: `
      ALTER TABLE orders ADD COLUMN pending_decision TEXT;
      ALTER TABLE orders ADD COLUMN waiting TEXT;
      ALTER TABLE orders ADD COLUMN step TEXT;
      ALTER TABLE orders ADD COLUMN outcome TEXT CHECK (outcome IN ('succeeded', 'failed', 'cancelled'));
      ALTER TABLE orders ADD COLUMN closed_at TEXT;

      -- One row per revision. work_order is the WorkOrder JSON without its
      -- authorization. Once approved, a revision never changes.
      CREATE TABLE order_revisions (
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL CHECK (revision >= 1),
        status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'superseded')),
        work_order TEXT NOT NULL,
        created_at TEXT NOT NULL,
        approved_at TEXT,
        PRIMARY KEY (order_id, revision)
      );

      CREATE TRIGGER approved_revisions_are_immutable
      BEFORE UPDATE OF work_order ON order_revisions
      WHEN OLD.status <> 'draft'
      BEGIN
        SELECT RAISE(ABORT, 'an approved revision cannot change');
      END;

      CREATE TABLE questions (
        question_id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL,
        attempt_id TEXT NOT NULL,
        text TEXT NOT NULL,
        evidence TEXT NOT NULL,
        expected_decision TEXT NOT NULL,
        -- Where the order goes once answered: back to intake or to execution.
        return_step TEXT NOT NULL CHECK (return_step IN ('intake', 'execute')),
        asked_at TEXT NOT NULL,
        answer TEXT,
        answered_by TEXT,
        answered_at TEXT,
        UNIQUE (attempt_id)
      );

      CREATE TABLE authorizations (
        authorization_id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL,
        actor TEXT NOT NULL,
        policy TEXT NOT NULL,
        executor TEXT NOT NULL,
        capabilities TEXT NOT NULL,
        limits TEXT NOT NULL,
        granted_at TEXT NOT NULL,
        revoked_at TEXT,
        revoke_reason TEXT
      );

      -- A claim lets one worker act on one step. fence grows with every claim on
      -- the order, so a write carrying an older fence is refused.
      CREATE TABLE claims (
        claim_id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL,
        step TEXT NOT NULL,
        fence INTEGER NOT NULL,
        worker TEXT NOT NULL,
        authorization_id TEXT NOT NULL REFERENCES authorizations(authorization_id),
        status TEXT NOT NULL CHECK (status IN ('active', 'completed', 'released', 'revoked')),
        created_at TEXT NOT NULL,
        ended_at TEXT,
        UNIQUE (order_id, fence)
      );

      CREATE UNIQUE INDEX one_active_claim_per_order ON claims (order_id) WHERE status = 'active';

      -- One executor call. response holds the validated ExecutorResponse JSON
      -- once the call returned; applied_at marks that the service acted on it.
      CREATE TABLE attempts (
        attempt_id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL,
        purpose TEXT NOT NULL CHECK (purpose IN ('intake', 'execute')),
        number INTEGER NOT NULL CHECK (number >= 1),
        claim_id TEXT REFERENCES claims(claim_id),
        executor TEXT NOT NULL,
        executor_version TEXT NOT NULL,
        context_versions TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        outcome TEXT,
        response TEXT,
        applied_at TEXT,
        UNIQUE (order_id, revision, purpose, number)
      );

      -- Recorded before a write, resolved after it. A row still 'intended' after
      -- a restart is reconciled against the file before anything else happens.
      CREATE TABLE operation_intents (
        operation_key TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL,
        attempt_id TEXT NOT NULL REFERENCES attempts(attempt_id),
        claim_id TEXT NOT NULL REFERENCES claims(claim_id),
        kind TEXT NOT NULL CHECK (kind IN ('publish_artifact')),
        path TEXT NOT NULL,
        expected_digest TEXT NOT NULL,
        size INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('intended', 'completed', 'ambiguous', 'absent')),
        created_at TEXT NOT NULL,
        resolved_at TEXT,
        resolution TEXT
      );

      CREATE TABLE artifacts (
        artifact_id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL,
        attempt_id TEXT NOT NULL REFERENCES attempts(attempt_id),
        operation_key TEXT NOT NULL UNIQUE REFERENCES operation_intents(operation_key),
        path TEXT NOT NULL,
        digest TEXT NOT NULL,
        size INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE reviews (
        review_id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL,
        attempt_id TEXT NOT NULL UNIQUE REFERENCES attempts(attempt_id),
        sequence INTEGER NOT NULL CHECK (sequence >= 1),
        artifacts TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (order_id, revision, sequence)
      );

      CREATE TABLE criterion_results (
        review_id TEXT NOT NULL REFERENCES reviews(review_id),
        criterion_id TEXT NOT NULL,
        result TEXT NOT NULL CHECK (result IN ('pass', 'fail', 'pending', 'unverified')),
        tested_version TEXT,
        evidence TEXT,
        reviewer TEXT NOT NULL,
        decided_at TEXT NOT NULL,
        PRIMARY KEY (review_id, criterion_id)
      );

      -- One row per distinct model call: a repeated callback for the same
      -- call_id is ignored.
      CREATE TABLE usage_records (
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        call_id TEXT NOT NULL,
        attempt_id TEXT REFERENCES attempts(attempt_id),
        phase TEXT NOT NULL CHECK (phase IN ('intake', 'execution', 'review', 'retry')),
        source TEXT NOT NULL,
        input_tokens INTEGER CHECK (input_tokens >= 0),
        output_tokens INTEGER CHECK (output_tokens >= 0),
        total_tokens INTEGER CHECK (total_tokens >= 0),
        recorded_at TEXT NOT NULL,
        PRIMARY KEY (order_id, call_id)
      );

      -- Every state change and decision, in order. Interventions and timing in
      -- the closure report are derived from this log.
      CREATE TABLE order_events (
        event_id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL,
        state_version INTEGER NOT NULL,
        from_state TEXT NOT NULL,
        to_state TEXT NOT NULL,
        kind TEXT NOT NULL,
        actor TEXT NOT NULL,
        reason TEXT,
        payload TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX order_events_by_order ON order_events (order_id, event_id);

      -- The primary key enforces one closure report per order.
      CREATE TABLE reports (
        order_id TEXT PRIMARY KEY REFERENCES orders(order_id),
        revision INTEGER NOT NULL,
        outcome TEXT NOT NULL CHECK (outcome IN ('succeeded', 'failed', 'cancelled')),
        report TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE observations (
        observation_id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        kind TEXT NOT NULL CHECK (kind IN ('missed_defect', 'false_rejection', 'impact_measurement')),
        review_id TEXT REFERENCES reviews(review_id),
        criterion_id TEXT,
        value TEXT,
        note TEXT NOT NULL,
        actor TEXT NOT NULL,
        observed_at TEXT NOT NULL
      );

      -- LangGraph checkpoints (engine/checkpointer.ts). Same layout as the
      -- tables of @langchain/langgraph-checkpoint-sqlite.
      CREATE TABLE lg_checkpoints (
        thread_id TEXT NOT NULL,
        checkpoint_ns TEXT NOT NULL DEFAULT '',
        checkpoint_id TEXT NOT NULL,
        parent_checkpoint_id TEXT,
        type TEXT,
        checkpoint BLOB,
        metadata BLOB,
        PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id)
      );

      CREATE TABLE lg_writes (
        thread_id TEXT NOT NULL,
        checkpoint_ns TEXT NOT NULL DEFAULT '',
        checkpoint_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        task_path TEXT NOT NULL DEFAULT '',
        idx INTEGER NOT NULL,
        channel TEXT NOT NULL,
        type TEXT,
        value BLOB,
        PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id, task_id, idx)
      );
    `,
  },
  {
    // The executor process of an attempt (process group and start time), so a
    // process left running by a crashed service can be stopped on restart.
    version: 3,
    sql: `
      ALTER TABLE attempts ADD COLUMN process TEXT;
      ALTER TABLE attempts ADD COLUMN process_ended_at TEXT;
    `,
  },
  {
    // One candidate can be reviewed more than once: a review that could not
    // check a criterion is repeated on retry, and a person can ask for the files
    // to be reviewed again as they are now. Migration 2 allowed one review per
    // attempt (UNIQUE on reviews.attempt_id). SQLite cannot drop a constraint,
    // so the table is rebuilt: every row is copied with its IDs, and the rows
    // of criterion_results and observations that refer to a review stay as they
    // are. Foreign keys are checked at commit instead of per statement, so the
    // commit fails, and nothing changes, unless every reference that held
    // before still holds.
    version: 4,
    sql: `
      PRAGMA defer_foreign_keys = ON;

      CREATE TABLE reviews_before_4 AS SELECT * FROM reviews ORDER BY rowid;
      DROP TABLE reviews;

      CREATE TABLE reviews (
        review_id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL,
        -- The candidate that was reviewed. Several reviews can name one attempt.
        attempt_id TEXT NOT NULL REFERENCES attempts(attempt_id),
        sequence INTEGER NOT NULL CHECK (sequence >= 1),
        artifacts TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (order_id, revision, sequence)
      );

      INSERT INTO reviews (review_id, order_id, revision, attempt_id, sequence, artifacts, created_at)
        SELECT review_id, order_id, revision, attempt_id, sequence, artifacts, created_at FROM reviews_before_4 ORDER BY rowid;
      DROP TABLE reviews_before_4;
    `,
  },
  {
    // Checks that run a command. project_check_sets keeps what the project
    // owner accepted: one row per acceptance, never changed; the latest row of
    // a project is in force. check_runs records every command the service
    // started for a review, with its process (so a process left running by a
    // crashed service can be stopped on restart) and, once it ended, its result.
    version: 5,
    sql: `
      CREATE TABLE project_check_sets (
        set_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        path TEXT NOT NULL,
        digest TEXT NOT NULL,
        checks TEXT NOT NULL,
        accepted_by TEXT NOT NULL,
        accepted_at TEXT NOT NULL
      );

      CREATE INDEX project_check_sets_by_project ON project_check_sets (project_id);

      CREATE TABLE check_runs (
        run_id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL,
        attempt_id TEXT NOT NULL REFERENCES attempts(attempt_id),
        criterion_id TEXT NOT NULL,
        check_name TEXT NOT NULL,
        process TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        -- completed: the command ended by itself; timed_out: stopped at its
        -- time limit; stopped: the order was cancelled or the service stopped;
        -- interrupted: found still open after a restart.
        outcome TEXT CHECK (outcome IN ('completed', 'timed_out', 'stopped', 'interrupted')),
        -- The CommandRun JSON for a run that completed or timed out.
        result TEXT
      );

      CREATE INDEX check_runs_by_order ON check_runs (order_id, started_at);
    `,
  },
  {
    // What the service brought into the project from the work copy of an
    // execution attempt, and what it left out: the ImportRecord JSON. NULL for
    // an attempt that had no work copy, or whose candidate was not imported.
    version: 6,
    sql: `
      ALTER TABLE attempts ADD COLUMN import TEXT;
    `,
  },
  {
    // The interface a person's decision came through (cli, plugin), for each
    // event that decision wrote. NULL for what the service or an executor
    // caused, and for every event written before this column.
    version: 7,
    sql: `
      ALTER TABLE order_events ADD COLUMN interface TEXT;
    `,
  },
  {
    // Blocks: what stopped an order on its way, how far up the ladder it went
    // and how it ended. One row per block; facts and steps are JSON. resume_at
    // is set while the service waits to retry a call by itself, and
    // wait_version is the order's state version during that wait, so that a
    // decision taken meanwhile is never overtaken. attempts.refusals keeps the
    // writes the service refused during a call (the AttemptRefusals JSON); NULL
    // for a call with none.
    version: 8,
    sql: `
      CREATE TABLE blocks (
        block_id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL,
        kind TEXT NOT NULL,
        attempt INTEGER,
        step TEXT NOT NULL CHECK (step IN ('intake', 'execute', 'review')),
        facts TEXT NOT NULL,
        rung INTEGER NOT NULL,
        steps TEXT NOT NULL,
        opened_at TEXT NOT NULL,
        resume_at TEXT,
        wait_version INTEGER,
        superseded_by TEXT REFERENCES blocks(block_id),
        ended_at TEXT,
        ending TEXT CHECK (ending IN ('recovered', 'superseded', 'person')),
        ended_by TEXT,
        command TEXT
      );

      CREATE INDEX blocks_by_order ON blocks (order_id, opened_at);

      ALTER TABLE attempts ADD COLUMN refusals TEXT;
    `,
  },
  {
    // The owner's rules. project_policy_sets keeps what the project owner
    // accepted: one row per acceptance, never changed; the latest row of a
    // project is in force. system_decisions records what the service concluded
    // at a gate under those rules: one row per conclusion, with the policy it
    // was reached under. state_version is the order's state version while a
    // person decides that gate; their command is written onto the row, and
    // agreed says whether it matched a conclusion the service only recorded.
    // An authorization granted by a rule names the policy and the rule.
    version: 9,
    sql: `
      CREATE TABLE project_policy_sets (
        set_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        source TEXT NOT NULL CHECK (source IN ('file', 'basic')),
        path TEXT NOT NULL,
        digest TEXT NOT NULL,
        rules TEXT NOT NULL,
        accepted_by TEXT NOT NULL,
        accepted_at TEXT NOT NULL
      );

      CREATE INDEX project_policy_sets_by_project ON project_policy_sets (project_id);

      CREATE TABLE system_decisions (
        decision_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL,
        gate TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('shadow', 'auto')),
        decider TEXT NOT NULL,
        verdict TEXT NOT NULL CHECK (verdict IN ('allow', 'escalate')),
        reason TEXT NOT NULL,
        policy_digest TEXT NOT NULL,
        rule_id TEXT,
        state_version INTEGER,
        decided_at TEXT NOT NULL,
        person_command TEXT,
        person_actor TEXT,
        person_at TEXT,
        agreed INTEGER CHECK (agreed IN (0, 1))
      );

      CREATE INDEX system_decisions_by_order ON system_decisions (order_id, decided_at);
      CREATE INDEX system_decisions_by_project ON system_decisions (project_id, gate, decided_at);

      ALTER TABLE authorizations ADD COLUMN policy_digest TEXT;
      ALTER TABLE authorizations ADD COLUMN rule_id TEXT;
    `,
  },
  {
    // Stage 4, real executors: which executor works a project's orders, as its
    // owner chose it. Every choice is kept; the latest one is in force, and
    // "none" takes the executor away. settings holds what the owner agreed to
    // with the choice: the model, the billing source they saw, the limits
    // proposed for each order and how long one call may take.
    version: 10,
    sql: `
      CREATE TABLE project_executor_choices (
        choice_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        executor TEXT NOT NULL,
        settings TEXT NOT NULL,
        chosen_by TEXT NOT NULL,
        chosen_at TEXT NOT NULL
      );

      CREATE INDEX project_executor_choices_by_project ON project_executor_choices (project_id);
    `,
  },
  {
    // Stage 5, the judging roles. role_calls holds every call of a role (the
    // evaluator at negotiation and at acceptance, the arbiter, the resolver):
    // one row per call, numbered within its order and purpose. response holds
    // the validated answer once the call returned, and applied_at marks that
    // the service acted on it, as for an attempt. input_digest is the digest
    // of the request the role was given.
    //
    // Two tables are rebuilt, because SQLite cannot widen a CHECK: usage_records
    // for the four phases of the roles' calls (and the role call a record
    // belongs to), system_decisions for the verdict "deny" (and the role call
    // and the request digest of a conclusion a role reached). No table refers
    // to either. Every row is copied with its values, in its order; the columns
    // added hold nothing for a row that existed before. Foreign keys are
    // checked at commit, so the commit fails, and nothing changes, unless every
    // reference that held before still holds.
    version: 11,
    sql: `
      PRAGMA defer_foreign_keys = ON;

      CREATE TABLE role_calls (
        call_id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL,
        purpose TEXT NOT NULL CHECK (purpose IN ('negotiate', 'judge', 'arbitrate', 'resolve')),
        number INTEGER NOT NULL CHECK (number >= 1),
        -- What the call is about: a block, the attempt whose candidate is
        -- judged, the revision of a draft.
        subject TEXT,
        executor TEXT NOT NULL,
        executor_version TEXT NOT NULL,
        model TEXT,
        input_digest TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        outcome TEXT,
        response TEXT,
        applied_at TEXT,
        UNIQUE (order_id, purpose, number)
      );

      CREATE INDEX role_calls_by_order ON role_calls (order_id, started_at);

      CREATE TABLE usage_records_before_11 AS SELECT * FROM usage_records ORDER BY rowid;
      DROP TABLE usage_records;

      CREATE TABLE usage_records (
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        call_id TEXT NOT NULL,
        attempt_id TEXT REFERENCES attempts(attempt_id),
        phase TEXT NOT NULL CHECK (phase IN ('intake', 'execution', 'review', 'retry', 'negotiation', 'evaluation', 'arbitration', 'resolution')),
        source TEXT NOT NULL,
        input_tokens INTEGER CHECK (input_tokens >= 0),
        output_tokens INTEGER CHECK (output_tokens >= 0),
        total_tokens INTEGER CHECK (total_tokens >= 0),
        recorded_at TEXT NOT NULL,
        -- The call of a role the record belongs to; NULL for a worker's call.
        role_call_id TEXT REFERENCES role_calls(call_id),
        PRIMARY KEY (order_id, call_id)
      );

      INSERT INTO usage_records (order_id, call_id, attempt_id, phase, source, input_tokens, output_tokens, total_tokens, recorded_at)
        SELECT order_id, call_id, attempt_id, phase, source, input_tokens, output_tokens, total_tokens, recorded_at FROM usage_records_before_11 ORDER BY rowid;
      DROP TABLE usage_records_before_11;

      CREATE TABLE system_decisions_before_11 AS SELECT * FROM system_decisions ORDER BY rowid;
      DROP TABLE system_decisions;

      CREATE TABLE system_decisions (
        decision_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL,
        gate TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('shadow', 'auto')),
        decider TEXT NOT NULL,
        verdict TEXT NOT NULL CHECK (verdict IN ('allow', 'deny', 'escalate')),
        reason TEXT NOT NULL,
        policy_digest TEXT NOT NULL,
        rule_id TEXT,
        state_version INTEGER,
        decided_at TEXT NOT NULL,
        person_command TEXT,
        person_actor TEXT,
        person_at TEXT,
        agreed INTEGER CHECK (agreed IN (0, 1)),
        -- For a conclusion a role reached: its call, and the digest of the
        -- request it was given.
        call_id TEXT REFERENCES role_calls(call_id),
        input_digest TEXT
      );

      INSERT INTO system_decisions (decision_id, project_id, order_id, revision, gate, mode, decider, verdict, reason, policy_digest, rule_id, state_version, decided_at,
                                    person_command, person_actor, person_at, agreed)
        SELECT decision_id, project_id, order_id, revision, gate, mode, decider, verdict, reason, policy_digest, rule_id, state_version, decided_at,
               person_command, person_actor, person_at, agreed FROM system_decisions_before_11 ORDER BY rowid;
      DROP TABLE system_decisions_before_11;

      CREATE INDEX system_decisions_by_order ON system_decisions (order_id, decided_at);
      CREATE INDEX system_decisions_by_project ON system_decisions (project_id, gate, decided_at);
    `,
  },
  {
    // The commands the evaluator runs to judge a candidate are recorded in
    // check_runs beside a check's own runs: the judge call that caused the
    // run, and the command as JSON (both NULL for a check's own run). Additive:
    // every existing row is as it was.
    version: 12,
    sql: `
      ALTER TABLE check_runs ADD COLUMN role_call_id TEXT REFERENCES role_calls(call_id);
      ALTER TABLE check_runs ADD COLUMN argv TEXT;
    `,
  },
  {
    // Canaries (autonomous delivery stage 5, slice 7a): known-bad candidates a
    // project keeps, the runs that replay them to the evaluator, and the gates
    // held at a person after a run accepted one. Additive: no table that
    // existed changes.
    version: 13,
    sql: `
      CREATE TABLE canary_cases (
        case_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        -- The order, revision and review the candidate came from.
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL,
        review_id TEXT NOT NULL REFERENCES reviews(review_id),
        source TEXT NOT NULL CHECK (source IN ('first_delivery_failed', 'returned_by_person')),
        -- The agreement in force (JSON) and the person's original request.
        contract TEXT NOT NULL,
        original_request TEXT NOT NULL,
        -- The criteria known to fail (JSON list of IDs).
        failing TEXT NOT NULL,
        -- The kept files (JSON list of path, digest, size); their bytes lie under
        -- the state directory, canaries/<case_id>/files.
        files TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX canary_cases_by_project ON canary_cases (project_id, created_at);

      CREATE TABLE canary_runs (
        run_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        policy_digest TEXT NOT NULL,
        -- The digest of the accepted check set the run used; NULL where none was accepted.
        check_set_digest TEXT,
        -- The evaluator, as a role actor.
        evaluator TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        -- NULL while the run is open.
        outcome TEXT CHECK (outcome IN ('clean', 'miss', 'inconclusive', 'interrupted')),
        -- The result of each case and variant (JSON).
        results TEXT NOT NULL DEFAULT '[]',
        known_tokens INTEGER NOT NULL DEFAULT 0 CHECK (known_tokens >= 0),
        unknown_calls INTEGER NOT NULL DEFAULT 0 CHECK (unknown_calls >= 0),
        reason TEXT
      );

      CREATE INDEX canary_runs_by_project ON canary_runs (project_id, started_at);

      CREATE TABLE gate_holds (
        hold_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        gate TEXT NOT NULL,
        reason TEXT NOT NULL,
        -- What caused the hold (JSON).
        cause TEXT NOT NULL,
        held_at TEXT NOT NULL
      );

      CREATE INDEX gate_holds_by_project ON gate_holds (project_id, gate, held_at);
    `,
  },
  {
    // Stage 5, slice 7b: the sampled audit (J14). An order that closed with no
    // person judging a criterion may be marked for a person to look at
    // afterwards. Additive: no table that existed changes.
    version: 14,
    sql: `
      CREATE TABLE audits (
        order_id TEXT PRIMARY KEY REFERENCES orders(order_id),
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        -- The number of such orders of the project when it was marked, itself included.
        count INTEGER NOT NULL CHECK (count >= 1),
        marked_at TEXT NOT NULL,
        -- NULL while nobody looked.
        looked_at TEXT,
        finding TEXT CHECK (finding IN ('nothing', 'missed_defect', 'false_rejection'))
      );

      CREATE INDEX audits_by_project ON audits (project_id, marked_at);
    `,
  },
  {
    // Stage 5, slice 8: the `clarify` gate. A question keeps the answer the
    // resolver gave it, whole, in either mode and whether or not the worker was
    // given it: the answer, whether it was a default the project does not
    // settle, the evidence, who answered and the mode. Additive: NULL for every
    // question the resolver was not asked.
    version: 15,
    sql: `
      ALTER TABLE questions ADD COLUMN resolver_answer TEXT;
      ALTER TABLE questions ADD COLUMN resolver_assumed INTEGER CHECK (resolver_assumed IN (0, 1));
      ALTER TABLE questions ADD COLUMN resolver_evidence TEXT;
      ALTER TABLE questions ADD COLUMN resolver_by TEXT;
      ALTER TABLE questions ADD COLUMN resolver_mode TEXT CHECK (resolver_mode IN ('auto', 'shadow'));
    `,
  },
  {
    // A judging role may start a process (`spawn`), recorded on its call as an
    // attempt's process is (attempts.process): the process group and the start
    // time the kernel gave it, as JSON, and when it was seen to end. The next
    // start of the service stops one that a crash left running. Additive: NULL
    // for every call that started none.
    version: 16,
    sql: `
      ALTER TABLE role_calls ADD COLUMN process TEXT;
      ALTER TABLE role_calls ADD COLUMN process_ended_at TEXT;
    `,
  },
  {
    // The judge calls of a canary run have no role call: a process the evaluator
    // starts for one is recorded on the run, in the same two columns (the process
    // group and start time the kernel gave it, as JSON, and when it was seen to
    // end). The next start of the service stops one that a crash left running.
    // Additive: NULL for every run that started none.
    version: 17,
    sql: `
      ALTER TABLE canary_runs ADD COLUMN process TEXT;
      ALTER TABLE canary_runs ADD COLUMN process_ended_at TEXT;
    `,
  },
  {
    // Setting up a machine, slice 3: what is true of the machine, kept by the
    // service. Every change is a new row with who made it and when; the latest
    // row is in force, as for a project's executor (project_executor_choices),
    // and a row is never updated or removed (the triggers). A row carries both
    // parts: the executor new projects get by default (executor and settings,
    // both NULL when there is none; the settings are those of an executor
    // choice, with the credential as a reference, never a key), and the
    // directories the wall shows besides the system's (wall_read, a JSON list
    // of absolute paths, NULL when none were set). A change of one part keeps
    // the other as it was; "changed" lists the parts this row changed, so that
    // the answer can say who set each part and when. Additive: a new table.
    version: 18,
    sql: `
      CREATE TABLE machine_settings (
        setting_id TEXT PRIMARY KEY,
        executor TEXT,
        settings TEXT,
        wall_read TEXT,
        changed TEXT NOT NULL,
        changed_by TEXT NOT NULL,
        changed_at TEXT NOT NULL,
        CHECK ((executor IS NULL) = (settings IS NULL))
      );

      CREATE TRIGGER machine_settings_are_not_updated
      BEFORE UPDATE ON machine_settings
      BEGIN
        SELECT RAISE(ABORT, 'machine settings are kept as they were: a change is a new row');
      END;

      CREATE TRIGGER machine_settings_are_not_deleted
      BEFORE DELETE ON machine_settings
      BEGIN
        SELECT RAISE(ABORT, 'machine settings are kept as they were: a change is a new row');
      END;
    `,
  },
  {
    // Setting up a machine, slice 4: the try-out, one short message to an executor outside any order. A row
    // is made when it starts and ended when it is over: the candidate choice as it was asked for (a credential is
    // a reference, never a key), who asked, whether it was asked to save the choice as the machine's default,
    // the process while it runs (the process group and the start time the kernel gave it, as JSON, and when it
    // was seen to end: as attempts, role calls and canary runs record theirs, so the next start of the service
    // stops one a crash left running), and how it ended: answered or failed, the kind and the reason of a
    // failure, the answer (cut), how long it took and what it used. What it used belongs to no project or
    // order. A machine setting that was saved by a try-out names it (tryout_id; NULL for a setting no try-out
    // answered, "set, not tried"). Additive: a new table and a new column that is NULL for every earlier row.
    version: 19,
    sql: `
      CREATE TABLE tryouts (
        tryout_id TEXT PRIMARY KEY,
        candidate TEXT NOT NULL,
        requested_by TEXT NOT NULL,
        save_as_default INTEGER NOT NULL CHECK (save_as_default IN (0, 1)),
        started_at TEXT NOT NULL,
        process TEXT,
        process_ended_at TEXT,
        ended_at TEXT,
        outcome TEXT CHECK (outcome IN ('answered', 'failed')),
        failure_kind TEXT,
        detail TEXT,
        answer TEXT,
        duration_ms INTEGER,
        input_tokens INTEGER,
        output_tokens INTEGER,
        total_tokens INTEGER,
        CHECK ((ended_at IS NULL) = (outcome IS NULL))
      );

      ALTER TABLE machine_settings ADD COLUMN tryout_id TEXT REFERENCES tryouts(tryout_id);
    `,
  },
  {
    // The renewal of Claude Code's login, the records. The usage phase "renewal" (what a renewal that reached a
    // model used) needs usage_records rebuilt, because SQLite cannot widen a CHECK: every row is copied with its
    // values, in its order, and nothing refers to the table. A try-out's record gains its usage (JSON, NULL for
    // every earlier try-out). login_holds holds the hold on Vigivela's login by rows that are only added: a "set"
    // row, then a "lift" row; the hold stands while the newest row is a "set". The cause is JSON: for a set, the
    // order and attempt or the try-out, and its usage; for a lift, the person's action and the order or try-out.
    version: 20,
    sql: `
      PRAGMA defer_foreign_keys = ON;

      CREATE TABLE usage_records_before_20 AS SELECT * FROM usage_records ORDER BY rowid;
      DROP TABLE usage_records;

      CREATE TABLE usage_records (
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        call_id TEXT NOT NULL,
        attempt_id TEXT REFERENCES attempts(attempt_id),
        phase TEXT NOT NULL CHECK (phase IN ('intake', 'execution', 'review', 'retry', 'negotiation', 'evaluation', 'arbitration', 'resolution', 'renewal')),
        source TEXT NOT NULL,
        input_tokens INTEGER CHECK (input_tokens >= 0),
        output_tokens INTEGER CHECK (output_tokens >= 0),
        total_tokens INTEGER CHECK (total_tokens >= 0),
        recorded_at TEXT NOT NULL,
        role_call_id TEXT REFERENCES role_calls(call_id),
        PRIMARY KEY (order_id, call_id)
      );

      INSERT INTO usage_records (order_id, call_id, attempt_id, phase, source, input_tokens, output_tokens, total_tokens, recorded_at, role_call_id)
        SELECT order_id, call_id, attempt_id, phase, source, input_tokens, output_tokens, total_tokens, recorded_at, role_call_id FROM usage_records_before_20 ORDER BY rowid;
      DROP TABLE usage_records_before_20;

      ALTER TABLE tryouts ADD COLUMN usage TEXT;

      CREATE TABLE login_holds (
        hold_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('set', 'lift')),
        at TEXT NOT NULL,
        cause TEXT NOT NULL CHECK (json_valid(cause))
      );

      CREATE TRIGGER login_holds_are_not_updated
      BEFORE UPDATE ON login_holds
      BEGIN
        SELECT RAISE(ABORT, 'holds are kept as they were: a change is a new row');
      END;

      CREATE TRIGGER login_holds_are_not_deleted
      BEFORE DELETE ON login_holds
      BEGIN
        SELECT RAISE(ABORT, 'holds are kept as they were: a change is a new row');
      END;
    `,
  },
  {
    // What each model call reported beside its tokens: the models that ran (JSON), the turns, the duration and how
    // the call ended. Additive; every earlier row reads NULL in all four. There is no CHECK on any of them: recordUsage
    // uses INSERT OR IGNORE, and SQLite then drops a row that fails a CHECK without an error, so a bad observation would
    // cost the record its tokens. Values are made good before the store. A CHECK on the list of end kinds would also
    // need the table rebuilt for each later kind.
    version: 21,
    sql: `
      ALTER TABLE usage_records ADD COLUMN models TEXT;
      ALTER TABLE usage_records ADD COLUMN turns INTEGER;
      ALTER TABLE usage_records ADD COLUMN duration_ms INTEGER;
      ALTER TABLE usage_records ADD COLUMN end_kind TEXT;
    `,
  },
  {
    // The program that tells the owner of a waiting order, one more part of the machine's settings, and one row for each
    // wait it was run for (src/store/notices.ts). Additive; every earlier row of the settings names none.
    version: 22,
    sql: `
      ALTER TABLE machine_settings ADD COLUMN notify TEXT;

      CREATE TABLE notices (
        notice_id INTEGER PRIMARY KEY,
        order_id TEXT REFERENCES orders(order_id),
        state_version INTEGER,
        program TEXT NOT NULL,
        begun_at TEXT NOT NULL,
        ended_at TEXT,
        outcome TEXT CHECK (outcome IN ('sent', 'failed', 'timed_out', 'cut_short', 'not_told')),
        process TEXT,
        UNIQUE (order_id, state_version),
        CHECK ((order_id IS NULL) = (state_version IS NULL)),
        CHECK ((ended_at IS NULL) = (outcome IS NULL))
      );
    `,
  },
  {
    // The exchanges of Vigivela's own login of Claude Code (src/store/login-exchanges.ts): one row for each, recorded before
    // its first rename. who is the person who signed in, payer the plan that pays (never an account). The state goes
    // wanted, renamed, done, or else failed; a finished row (done or failed) is never changed again, and none is deleted.
    version: 23,
    sql: `
      CREATE TABLE login_exchanges (
        exchange_id TEXT PRIMARY KEY,
        who TEXT NOT NULL,
        payer TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        state TEXT NOT NULL CHECK (state IN ('wanted', 'renamed', 'done', 'failed')),
        reason TEXT,
        CHECK ((ended_at IS NULL) = (state IN ('wanted', 'renamed')))
      );

      CREATE TRIGGER login_exchanges_finished_stay
      BEFORE UPDATE ON login_exchanges
      WHEN OLD.state IN ('done', 'failed')
      BEGIN
        SELECT RAISE(ABORT, 'a finished exchange of the login is kept as it was');
      END;

      CREATE TRIGGER login_exchanges_are_not_deleted
      BEFORE DELETE ON login_exchanges
      BEGIN
        SELECT RAISE(ABORT, 'exchanges of the login are kept');
      END;
    `,
  },
  {
    // A retry made by signing in again (src/engine/login-retries.ts) is recorded beside the conclusion of the rules that
    // waited for a person, in `shadow`: by_sign_in is 1 there. Such a row is not a person agreeing or disagreeing with the
    // rules, so the counts of agreement leave it out. Additive; every earlier row reads NULL.
    version: 24,
    sql: `
      ALTER TABLE system_decisions ADD COLUMN by_sign_in INTEGER CHECK (by_sign_in IN (1));
    `,
  },
  {
    // The journal (src/store/journal.ts): every act of a person, done or refused, as one entry that is never changed or
    // deleted. entry_id sorts by time. caller is what the client reported of itself (JSON, NULL where it sent nothing);
    // project_id and order_id name what the act was about, as it named them (no foreign key: a refused act may name a
    // project or an order that does not exist). code and message are those of a refusal or failure, masked; payload is
    // what the act changed (JSON). An event a person's act wrote names its entry (order_events.act_id). Additive: a new
    // table, and every earlier event reads NULL.
    version: 25,
    sql: `
      CREATE TABLE journal (
        entry_id TEXT PRIMARY KEY,
        at TEXT NOT NULL,
        version TEXT NOT NULL,
        kind TEXT NOT NULL,
        actor TEXT NOT NULL,
        caller TEXT,
        project_id TEXT,
        order_id TEXT,
        outcome TEXT NOT NULL CHECK (outcome IN ('done', 'refused', 'failed')),
        code TEXT,
        message TEXT,
        payload TEXT,
        CHECK ((outcome = 'done') = (code IS NULL))
      );
      CREATE INDEX journal_by_project ON journal (project_id, entry_id);
      CREATE INDEX journal_by_order ON journal (order_id, entry_id);

      CREATE TRIGGER journal_is_not_updated
      BEFORE UPDATE ON journal
      BEGIN
        SELECT RAISE(ABORT, 'the journal is kept as it was: an entry is never changed');
      END;

      CREATE TRIGGER journal_is_not_deleted
      BEFORE DELETE ON journal
      BEGIN
        SELECT RAISE(ABORT, 'the journal is kept as it was: an entry is never deleted');
      END;

      ALTER TABLE order_events ADD COLUMN act_id TEXT REFERENCES journal (entry_id);
    `,
  },
  {
    // Nothing changes in place without a trace (the audit trail, slice 7). Every row that exists stays as it is.
    //
    // An event of an order is never deleted, and nothing of it changes, except that its interface and its act are filled
    // in once, from NULL (writing the same value again changes nothing). A column added to order_events later needs these
    // triggers made again with it.
    //
    // project_source_sets keeps each set of sources a person accepted, with the act of the journal that accepted it (NULL
    // where no act was given): one row per acceptance, never changed; the latest row of a project is in force. The rows
    // of project_sources are the sets accepted before this migration: nothing writes them any more, and they are in force
    // for a project until its first set here.
    //
    // A canary case is never deleted: a removal by a person or a prune by the service marks it once, with the time, who
    // (person or service), the act of a person's removal and why. The views and the runs leave a marked case out; its
    // files are deleted as before. Every earlier case reads NULL in all four, as one never removed.
    //
    // draft_history keeps each draft written, numbered within its order and revision, and is only added to. Drafts
    // written before this migration have no row.
    version: 26,
    sql: `
      CREATE TRIGGER order_events_are_not_deleted
      BEFORE DELETE ON order_events
      BEGIN
        SELECT RAISE(ABORT, 'an event is kept as it was: it is never deleted');
      END;

      CREATE TRIGGER order_events_are_not_changed
      BEFORE UPDATE ON order_events
      WHEN NEW.event_id IS NOT OLD.event_id OR NEW.order_id IS NOT OLD.order_id OR NEW.revision IS NOT OLD.revision
        OR NEW.state_version IS NOT OLD.state_version OR NEW.from_state IS NOT OLD.from_state OR NEW.to_state IS NOT OLD.to_state
        OR NEW.kind IS NOT OLD.kind OR NEW.actor IS NOT OLD.actor OR NEW.reason IS NOT OLD.reason OR NEW.payload IS NOT OLD.payload
        OR NEW.created_at IS NOT OLD.created_at
        OR (OLD.interface IS NOT NULL AND NEW.interface IS NOT OLD.interface)
        OR (OLD.act_id IS NOT NULL AND NEW.act_id IS NOT OLD.act_id)
      BEGIN
        SELECT RAISE(ABORT, 'an event is kept as it was: only its interface and its act are filled in, once');
      END;

      CREATE TABLE project_source_sets (
        set_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        act_id TEXT REFERENCES journal (entry_id),
        sources TEXT NOT NULL CHECK (json_valid(sources)),
        accepted_at TEXT NOT NULL
      );
      CREATE INDEX project_source_sets_by_project ON project_source_sets (project_id);

      CREATE TRIGGER project_source_sets_are_not_updated
      BEFORE UPDATE ON project_source_sets
      BEGIN
        SELECT RAISE(ABORT, 'a set of sources is kept as it was: an acceptance adds a set');
      END;

      CREATE TRIGGER project_source_sets_are_not_deleted
      BEFORE DELETE ON project_source_sets
      BEGIN
        SELECT RAISE(ABORT, 'a set of sources is kept as it was: an acceptance adds a set');
      END;

      CREATE TRIGGER project_sources_are_not_updated
      BEFORE UPDATE ON project_sources
      BEGIN
        SELECT RAISE(ABORT, 'the sources accepted before are kept as they were: an acceptance adds a set');
      END;

      CREATE TRIGGER project_sources_are_not_deleted
      BEFORE DELETE ON project_sources
      BEGIN
        SELECT RAISE(ABORT, 'the sources accepted before are kept as they were: an acceptance adds a set');
      END;

      ALTER TABLE canary_cases ADD COLUMN removed_at TEXT;
      ALTER TABLE canary_cases ADD COLUMN removed_by TEXT CHECK (removed_by IN ('person', 'service'));
      ALTER TABLE canary_cases ADD COLUMN removed_act_id TEXT REFERENCES journal (entry_id);
      ALTER TABLE canary_cases ADD COLUMN removed_reason TEXT;

      CREATE TRIGGER canary_cases_are_not_deleted
      BEFORE DELETE ON canary_cases
      BEGIN
        SELECT RAISE(ABORT, 'a canary case is kept: a removal marks it');
      END;

      CREATE TRIGGER canary_cases_are_only_marked
      BEFORE UPDATE ON canary_cases
      WHEN OLD.removed_at IS NOT NULL
        OR NEW.case_id IS NOT OLD.case_id OR NEW.project_id IS NOT OLD.project_id OR NEW.order_id IS NOT OLD.order_id
        OR NEW.revision IS NOT OLD.revision OR NEW.review_id IS NOT OLD.review_id OR NEW.source IS NOT OLD.source
        OR NEW.contract IS NOT OLD.contract OR NEW.original_request IS NOT OLD.original_request OR NEW.failing IS NOT OLD.failing
        OR NEW.files IS NOT OLD.files OR NEW.created_at IS NOT OLD.created_at
        OR NEW.removed_at IS NULL OR NEW.removed_by IS NULL OR NEW.removed_reason IS NULL
        OR (NEW.removed_by = 'service' AND NEW.removed_act_id IS NOT NULL)
      BEGIN
        SELECT RAISE(ABORT, 'a canary case is kept as it was: a removal marks it once, with its time, who and why');
      END;

      CREATE TABLE draft_history (
        order_id TEXT NOT NULL REFERENCES orders(order_id),
        revision INTEGER NOT NULL CHECK (revision >= 1),
        sequence INTEGER NOT NULL CHECK (sequence >= 1),
        work_order TEXT NOT NULL,
        written_at TEXT NOT NULL,
        PRIMARY KEY (order_id, revision, sequence)
      );

      CREATE TRIGGER draft_history_is_not_updated
      BEFORE UPDATE ON draft_history
      BEGIN
        SELECT RAISE(ABORT, 'a draft is kept as it was written');
      END;

      CREATE TRIGGER draft_history_is_not_deleted
      BEFORE DELETE ON draft_history
      BEGIN
        SELECT RAISE(ABORT, 'a draft is kept as it was written');
      END;
    `,
  },
  {
    // What each call and decision ran under (the audit trail, slice 5). Rows written before this migration read NULL in
    // every new column: nothing is filled in after the fact.
    //
    // walls: the walls the call or command ran behind, as JSON, a list of records with their purpose. Today there is one,
    // { "purpose": "call", "mode": "bwrap" | "srt" | "off" | "unavailable", "from": "setting" | "variable" | "default" };
    // a wall around an agent's actions is added beside it later, with another purpose, without changing this shape.
    // vigivela_version: the version of Vigivela that made the call.
    // model (attempts): the models the program reported for the call, in its order, joined by ", "; else the model the
    // executor's settings named; NULL when neither named one.
    // account_fingerprint: for a call of a program that names the account it is logged in to, an HMAC-SHA256 (hex) of that
    // name, with a key the state directory keeps. Never the account itself.
    version: 27,
    sql: `
      ALTER TABLE attempts ADD COLUMN walls TEXT;
      ALTER TABLE attempts ADD COLUMN vigivela_version TEXT;
      ALTER TABLE attempts ADD COLUMN model TEXT;
      ALTER TABLE attempts ADD COLUMN account_fingerprint TEXT;

      ALTER TABLE role_calls ADD COLUMN walls TEXT;
      ALTER TABLE role_calls ADD COLUMN vigivela_version TEXT;
      ALTER TABLE role_calls ADD COLUMN account_fingerprint TEXT;

      ALTER TABLE check_runs ADD COLUMN walls TEXT;
      ALTER TABLE check_runs ADD COLUMN vigivela_version TEXT;

      ALTER TABLE tryouts ADD COLUMN walls TEXT;
      ALTER TABLE tryouts ADD COLUMN vigivela_version TEXT;
      ALTER TABLE tryouts ADD COLUMN account_fingerprint TEXT;

      ALTER TABLE canary_runs ADD COLUMN walls TEXT;
      ALTER TABLE canary_runs ADD COLUMN vigivela_version TEXT;
      ALTER TABLE canary_runs ADD COLUMN account_fingerprint TEXT;
    `,
  },
  {
    // Login exchanges are agent-specific; existing exchanges retain Claude Code.
    version: 28,
    sql: `
      ALTER TABLE login_exchanges ADD COLUMN agent TEXT NOT NULL DEFAULT 'claude-code'
        CHECK (agent IN ('claude-code', 'codex-cli'));
      CREATE INDEX login_exchanges_agent_state ON login_exchanges (agent, state);
      CREATE TABLE codex_control_runs (
        control_id TEXT PRIMARY KEY,
        operation TEXT NOT NULL CHECK (operation IN ('probe', 'logout')),
        process TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT
      );
    `,
  },
  {
    // What each call of an executor was sent and what the agent did on the way (the audit trail, slice 3), written and
    // read through src/store/calls.ts only. Additive: two new tables and a column on each kind of call; every row
    // written before this migration reads NULL in the new columns, and nothing is filled in after the fact.
    //
    // call_texts: one row per text, by the digest (`sha256:<hex>`) of the text as kept: masked, and with each document
    // given as context in place of its path and digest. text is its gzip; bytes its size before, stored_bytes after.
    //
    // call_runs: one row per run of a call. call_kind and call_id name the call: an attempt, a role call, a try-out, or a
    // canary run (whose judge calls have no row of their own: their runs are numbered on the run, in order). order_id is
    // the order of an attempt or a role call, NULL for the others. place is the run's place among the call's runs, from
    // 1. sent_digest names its text. way is the gzip of its steps as JSON lines, written once when the call settles,
    // however it ended (a service that died in a call keeps the text of the run and not its way); way_bytes and
    // way_stored_bytes are its size before and after; steps_dropped counts the steps past the call's bound, which are
    // counted and not kept. A run is never deleted. The bound of the store removes a run's way and marks the run once
    // (removed_at, and removed_entry, the journal entry that says so), and deletes each text no unremoved run names.
    //
    // attempts.sent_digest, role_calls.sent_digest, tryouts.sent_digest: the digest of the text of the call's first run.
    // canary_runs.sent_digests: the digests of the texts of the run's calls, every run of each, in order (JSON).
    version: 29,
    sql: `
      CREATE TABLE call_texts (
        digest TEXT PRIMARY KEY CHECK (digest LIKE 'sha256:%'),
        text BLOB NOT NULL,
        bytes INTEGER NOT NULL CHECK (bytes >= 0),
        stored_bytes INTEGER NOT NULL CHECK (stored_bytes >= 0)
      );

      CREATE TABLE call_runs (
        run_id TEXT PRIMARY KEY,
        call_kind TEXT NOT NULL CHECK (call_kind IN ('attempt', 'role_call', 'tryout', 'canary')),
        call_id TEXT NOT NULL,
        order_id TEXT,
        place INTEGER NOT NULL CHECK (place >= 1),
        sent_digest TEXT NOT NULL,
        way BLOB,
        way_bytes INTEGER CHECK (way_bytes >= 0),
        way_stored_bytes INTEGER CHECK (way_stored_bytes >= 0),
        steps_dropped INTEGER CHECK (steps_dropped >= 0),
        started_at TEXT NOT NULL,
        ended_at TEXT,
        removed_at TEXT,
        removed_entry TEXT REFERENCES journal (entry_id),
        UNIQUE (call_kind, call_id, place),
        CHECK ((removed_at IS NULL) = (removed_entry IS NULL)),
        CHECK (removed_at IS NULL OR way IS NULL)
      );
      CREATE INDEX call_runs_by_order ON call_runs (order_id, started_at);
      CREATE INDEX call_runs_by_text ON call_runs (sent_digest);

      CREATE TRIGGER call_runs_are_not_deleted
      BEFORE DELETE ON call_runs
      BEGIN
        SELECT RAISE(ABORT, 'a run of a call is kept: its way may be removed, the run is not deleted');
      END;

      -- A run changes twice at most: once when its call settles (its way and its end), once when the bound removes its way.
      CREATE TRIGGER call_runs_change_once
      BEFORE UPDATE ON call_runs
      WHEN NEW.run_id IS NOT OLD.run_id OR NEW.call_kind IS NOT OLD.call_kind OR NEW.call_id IS NOT OLD.call_id
        OR NEW.order_id IS NOT OLD.order_id OR NEW.place IS NOT OLD.place OR NEW.sent_digest IS NOT OLD.sent_digest
        OR NEW.started_at IS NOT OLD.started_at
        OR (OLD.removed_at IS NOT NULL)
        OR (OLD.ended_at IS NOT NULL AND NEW.removed_at IS NULL)
        OR (NEW.removed_at IS NOT NULL AND (NEW.way IS NOT NULL OR NEW.way_bytes IS NOT OLD.way_bytes OR NEW.steps_dropped IS NOT OLD.steps_dropped OR NEW.ended_at IS NOT OLD.ended_at))
      BEGIN
        SELECT RAISE(ABORT, 'a run of a call is settled once and removed once, and is otherwise kept as it was');
      END;

      CREATE TRIGGER call_texts_are_not_changed
      BEFORE UPDATE ON call_texts
      BEGIN
        SELECT RAISE(ABORT, 'a text of a call is kept as it was sent');
      END;

      CREATE TRIGGER call_texts_named_are_kept
      BEFORE DELETE ON call_texts
      WHEN EXISTS (SELECT 1 FROM call_runs WHERE sent_digest = OLD.digest AND removed_at IS NULL)
      BEGIN
        SELECT RAISE(ABORT, 'a text that a run still names is kept');
      END;

      ALTER TABLE attempts ADD COLUMN sent_digest TEXT;
      ALTER TABLE role_calls ADD COLUMN sent_digest TEXT;
      ALTER TABLE tryouts ADD COLUMN sent_digest TEXT;
      ALTER TABLE canary_runs ADD COLUMN sent_digests TEXT;
    `,
  },
  {
    // The audit trail, slice 4, the login part: what an exchange of Vigivela's own login did, written with its row (a
    // finished row cannot change, so every fact is written when the row is made). act_id is the journal entry of the
    // `login.replace` act that wanted it, whose caller is that entry's. payer_before is the plan of the login in force
    // before, as a billing-source label (the plan after is `payer`); fingerprint_before and fingerprint_after are keyed
    // fingerprints of the account (never its name, address or organization); waited is JSON, {"calls":[...],"ms":N}, the
    // calls the exchange waited for and for how long. Each is NULL where it was not known. Additive: every earlier row
    // reads NULL, and nothing is backfilled.
    version: 30,
    sql: `
      ALTER TABLE login_exchanges ADD COLUMN act_id TEXT REFERENCES journal (entry_id);
      ALTER TABLE login_exchanges ADD COLUMN payer_before TEXT;
      ALTER TABLE login_exchanges ADD COLUMN fingerprint_before TEXT;
      ALTER TABLE login_exchanges ADD COLUMN fingerprint_after TEXT;
      ALTER TABLE login_exchanges ADD COLUMN waited TEXT;
    `,
  },
  {
    // An order's own directory. project_deliveries keeps each choice of where a project's results go, with the act that
    // made it: 'directory' (written straight into the project, what a project with no row does), 'branch' (each order
    // works in a git worktree on a branch of its own, and the owner takes it into main_line on this machine) or
    // 'request' (that branch goes to the remote that settings names, and the owner merges it there). settings (JSON) is
    // the rest of a 'request' choice: {"remote":{...},"with":"git","credential":null}, a credential by its reference.
    // order_trees is one row for each order placed while 'branch' or 'request' was in force, made with the order: top,
    // prefix and git_dir say where the
    // project lies in its repository, base is the commit the order starts from. The times are filled in once each, in
    // the order the order goes: ready_at (the worktree stands), removed_at (it is gone). delivered is the commit that was
    // last offered to the owner, ignored (JSON) the paths of the result that git ignores and the branch lacks, taken_in
    // the commit of main_line that holds the order, and merged whether main_line had moved on and was merged first.
    // When the worktree goes, kept_in names the directory its ignored files were put into, and branch_kept says whether
    // the branch stayed. An order without a row works in the project itself.
    // order_requests is one more row for an order placed while 'request' was in force, about its branch at the remote:
    // offers counts the commits offered to the owner, secret_finds how often a commit was stopped because of a secret,
    // cleared is a commit the owner sends all the same. main_before is the main line there as it was known before the
    // branch was first sent: what it held then is no merge of the order. sent is the commit the branch there was last given, there the one
    // it was last seen at and added how many of its commits are somebody else's; address and opens say where the request
    // is or the page that makes it, and not_opened why gh or glab could not make it. problem_* says why a branch was not sent and when it is tried again. clash (JSON) and
    // gone hold what the last look at the remote showed, and seen how the main line was seen to hold the order.
    // A run of canary_runs with cases_digest is a trial of an evaluator with the cases that ship with Vigivela: it speaks for
    // the machine, and project_id names the project whose order it was made for. answered (JSON) lists the models that wrote in it,
    // the one that wrote most first, as the agent reported it, and not_offered marks one that ended because the model asked for is not to be had.
    // role_calls.look says which of the two looks at a result a call was, and effort what was asked for beside the model.
    // reviews.looks (JSON) says who looked, where the order is delivered without its owner being asked.
    version: 31,
    sql: `
      -- The command that starts the project's page: '' for a project without one, NULL where nobody was asked.
      ALTER TABLE projects ADD COLUMN page_command TEXT;

      CREATE TABLE project_deliveries (
        delivery_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        act_id TEXT REFERENCES journal (entry_id),
        way TEXT NOT NULL CHECK (way IN ('directory', 'branch', 'request')),
        main_line TEXT,
        settings TEXT CHECK (settings IS NULL OR json_valid(settings)),
        chosen_at TEXT NOT NULL,
        CHECK ((way = 'directory') = (main_line IS NULL)),
        CHECK ((way = 'request') = (settings IS NOT NULL))
      );
      CREATE INDEX project_deliveries_by_project ON project_deliveries (project_id);

      CREATE TRIGGER project_deliveries_are_not_updated
      BEFORE UPDATE ON project_deliveries
      BEGIN
        SELECT RAISE(ABORT, 'a choice of where results go is kept as it was: a new choice adds a row');
      END;

      CREATE TRIGGER project_deliveries_are_not_deleted
      BEFORE DELETE ON project_deliveries
      BEGIN
        SELECT RAISE(ABORT, 'a choice of where results go is kept as it was: a new choice adds a row');
      END;

      CREATE TABLE order_trees (
        order_id TEXT PRIMARY KEY REFERENCES orders(order_id),
        top TEXT NOT NULL,
        prefix TEXT NOT NULL,
        git_dir TEXT NOT NULL,
        main_line TEXT NOT NULL,
        base TEXT NOT NULL,
        branch TEXT NOT NULL,
        tree TEXT NOT NULL,
        ready_at TEXT,
        delivered TEXT,
        ignored TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(ignored)),
        taken_in TEXT,
        merged INTEGER NOT NULL DEFAULT 0 CHECK (merged IN (0, 1)),
        kept_in TEXT,
        branch_kept INTEGER CHECK (branch_kept IS NULL OR branch_kept IN (0, 1)),
        removed_at TEXT
      );

      CREATE TRIGGER order_trees_keep_where_they_began
      BEFORE UPDATE ON order_trees
      WHEN NEW.order_id IS NOT OLD.order_id OR NEW.top IS NOT OLD.top OR NEW.prefix IS NOT OLD.prefix OR NEW.git_dir IS NOT OLD.git_dir
        OR NEW.main_line IS NOT OLD.main_line OR NEW.base IS NOT OLD.base OR NEW.branch IS NOT OLD.branch OR NEW.tree IS NOT OLD.tree
        OR (OLD.ready_at IS NOT NULL AND NEW.ready_at IS NOT OLD.ready_at)
        OR (OLD.taken_in IS NOT NULL AND NEW.taken_in IS NOT OLD.taken_in)
        OR (OLD.removed_at IS NOT NULL AND NEW.removed_at IS NOT OLD.removed_at)
      BEGIN
        SELECT RAISE(ABORT, 'where an order works is kept as it was when it was placed');
      END;

      CREATE TRIGGER order_trees_are_not_deleted
      BEFORE DELETE ON order_trees
      BEGIN
        SELECT RAISE(ABORT, 'where an order worked is kept with the order');
      END;

      CREATE TABLE order_requests (
        order_id TEXT PRIMARY KEY REFERENCES order_trees(order_id),
        remote TEXT NOT NULL CHECK (json_valid(remote)),
        offers INTEGER NOT NULL DEFAULT 0,
        secret_finds INTEGER NOT NULL DEFAULT 0,
        cleared TEXT,
        main_before TEXT,
        sent TEXT,
        there TEXT,
        added INTEGER NOT NULL DEFAULT 0,
        address TEXT,
        opens TEXT CHECK (opens IS NULL OR opens IN ('request', 'form')),
        not_opened TEXT,
        problem TEXT CHECK (problem IS NULL OR problem IN ('login', 'unreachable', 'moved', 'refused', 'secret')),
        problem_detail TEXT,
        problem_tries INTEGER NOT NULL DEFAULT 0,
        next_try TEXT,
        clash TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(clash)),
        gone INTEGER NOT NULL DEFAULT 0 CHECK (gone IN (0, 1)),
        seen TEXT CHECK (seen IS NULL OR seen IN ('merged', 'rebased', 'squashed', 'named', 'told', 'said')),
        CHECK ((address IS NULL) = (opens IS NULL)),
        CHECK ((problem IS NULL) = (problem_detail IS NULL))
      );

      CREATE TRIGGER order_requests_are_not_deleted
      BEFORE DELETE ON order_requests
      BEGIN
        SELECT RAISE(ABORT, 'what became of a request is kept with the order');
      END;

      ALTER TABLE canary_runs ADD COLUMN cases_digest TEXT;
      ALTER TABLE canary_runs ADD COLUMN answered TEXT;
      ALTER TABLE canary_runs ADD COLUMN not_offered INTEGER NOT NULL DEFAULT 0 CHECK (not_offered IN (0, 1));

      ALTER TABLE role_calls ADD COLUMN look INTEGER NOT NULL DEFAULT 1 CHECK (look IN (1, 2));
      ALTER TABLE role_calls ADD COLUMN effort TEXT;
      ALTER TABLE reviews ADD COLUMN looks TEXT CHECK (looks IS NULL OR json_valid(looks));
    `,
  },
  {
    // A series of orders (0.5.0): orders of one feature that build on each other, worked one after another and merged as
    // one request. series is one row for each; where it goes (branch, its name at the remote; main_line; remote, null
    // where results stay on this machine) is kept as it was when the series was placed. series_orders gives each order
    // its place. joined_at: when its result had passed and was committed, for the next one to start from; passed_at:
    // when the owner had the series go on past it, after a look they asked for or an end without success.
    // order_trees.goes_to is the name an order's branch is sent under, null for the order's own.
    version: 32,
    sql: `
      CREATE TABLE series (
        series_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        title TEXT NOT NULL CHECK (length(title) > 0),
        requester TEXT,
        branch TEXT NOT NULL,
        main_line TEXT NOT NULL,
        remote TEXT CHECK (remote IS NULL OR json_valid(remote)),
        created_at TEXT NOT NULL
      );
      CREATE INDEX series_by_project ON series (project_id);

      CREATE TRIGGER series_are_kept
      BEFORE UPDATE ON series
      BEGIN
        SELECT RAISE(ABORT, 'a series is kept as it was placed');
      END;

      CREATE TRIGGER series_are_not_deleted
      BEFORE DELETE ON series
      BEGIN
        SELECT RAISE(ABORT, 'a series is kept with its orders');
      END;

      CREATE TABLE series_orders (
        order_id TEXT PRIMARY KEY REFERENCES orders(order_id),
        series_id TEXT NOT NULL REFERENCES series(series_id),
        place INTEGER NOT NULL CHECK (place >= 1),
        look_after INTEGER NOT NULL DEFAULT 0 CHECK (look_after IN (0, 1)),
        joined_at TEXT,
        passed_at TEXT
      );
      CREATE INDEX series_orders_by_series ON series_orders (series_id, place);

      CREATE TRIGGER series_orders_keep_what_happened
      BEFORE UPDATE ON series_orders
      WHEN NEW.order_id IS NOT OLD.order_id OR NEW.series_id IS NOT OLD.series_id
        OR (OLD.joined_at IS NOT NULL AND (NEW.joined_at IS NOT OLD.joined_at OR NEW.place IS NOT OLD.place))
        OR (OLD.passed_at IS NOT NULL AND NEW.passed_at IS NOT OLD.passed_at)
      BEGIN
        SELECT RAISE(ABORT, 'the place of an order whose result is in the series is kept');
      END;

      CREATE TRIGGER series_orders_are_not_deleted
      BEFORE DELETE ON series_orders
      BEGIN
        SELECT RAISE(ABORT, 'an order stays in its series');
      END;

      ALTER TABLE order_trees ADD COLUMN goes_to TEXT;

      CREATE TRIGGER order_trees_keep_where_they_go
      BEFORE UPDATE ON order_trees
      WHEN NEW.goes_to IS NOT OLD.goes_to
      BEGIN
        SELECT RAISE(ABORT, 'where an order goes is kept as it was when it was placed');
      END;
    `,
  },
  {
    // The orders of a series depend on each other as a graph, and those that do not are worked at the same time. Until
    // now each one depended on the one before it.
    // series_after: `order_id` begins when `after_id` is done.
    // line: the number of an order's result in the line of results of its series, in the order they came in; also of one
    // that found everything there and changed nothing. upto: the last number of the line that its own work stands on.
    // base_now: the commit it stands on since it was put on top of a newer end of the line; null where it began.
    // moves_to: the commit its directory is still to be set to for that.
    // agreement_points: what an agreement took over from the orders whose results came in while it was at work, and
    // (criterion null) what one of them gave up. The newest row of a criterion counts.
    version: 33,
    sql: `
      CREATE TABLE series_after (
        order_id TEXT NOT NULL REFERENCES series_orders(order_id),
        after_id TEXT NOT NULL REFERENCES series_orders(order_id),
        PRIMARY KEY (order_id, after_id),
        CHECK (order_id <> after_id)
      );
      INSERT INTO series_after (order_id, after_id)
        SELECT o.order_id, b.order_id FROM series_orders o JOIN series_orders b ON b.series_id = o.series_id AND b.place = o.place - 1;

      CREATE TRIGGER series_after_is_not_updated
      BEFORE UPDATE ON series_after
      BEGIN
        SELECT RAISE(ABORT, 'what an order depends on is kept as it was placed');
      END;

      CREATE TRIGGER series_after_is_not_deleted
      BEFORE DELETE ON series_after
      BEGIN
        SELECT RAISE(ABORT, 'what an order depends on is kept as it was placed');
      END;

      ALTER TABLE series_orders ADD COLUMN line INTEGER;
      ALTER TABLE series_orders ADD COLUMN upto INTEGER NOT NULL DEFAULT 0;
      UPDATE series_orders SET line = place
        WHERE joined_at IS NOT NULL
          OR order_id IN (SELECT o.order_id FROM orders o JOIN order_trees t ON t.order_id = o.order_id WHERE o.state = 'closed' AND o.outcome = 'succeeded');
      UPDATE series_orders SET upto = place - 1 WHERE order_id IN (SELECT order_id FROM order_trees);

      DROP TRIGGER series_orders_keep_what_happened;
      CREATE TRIGGER series_orders_keep_what_happened
      BEFORE UPDATE ON series_orders
      WHEN NEW.order_id IS NOT OLD.order_id OR NEW.series_id IS NOT OLD.series_id OR NEW.place IS NOT OLD.place
        OR (OLD.joined_at IS NOT NULL AND NEW.joined_at IS NOT OLD.joined_at)
        OR (OLD.line IS NOT NULL AND (NEW.line IS NOT OLD.line OR NEW.upto IS NOT OLD.upto))
        OR (OLD.passed_at IS NOT NULL AND NEW.passed_at IS NOT OLD.passed_at)
      BEGIN
        SELECT RAISE(ABORT, 'the place of an order in its series is kept');
      END;

      ALTER TABLE order_trees ADD COLUMN base_now TEXT;
      ALTER TABLE order_trees ADD COLUMN moves_to TEXT;

      CREATE TABLE agreement_points (
        point_id INTEGER PRIMARY KEY,
        order_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        criterion_id TEXT NOT NULL,
        criterion TEXT CHECK (criterion IS NULL OR json_valid(criterion)),
        added_at TEXT NOT NULL,
        FOREIGN KEY (order_id, revision) REFERENCES order_revisions(order_id, revision)
      );
      CREATE INDEX agreement_points_by_revision ON agreement_points (order_id, revision);

      CREATE TRIGGER agreement_points_are_not_updated
      BEFORE UPDATE ON agreement_points
      BEGIN
        SELECT RAISE(ABORT, 'what an agreement took over is kept as it was');
      END;

      CREATE TRIGGER agreement_points_are_not_deleted
      BEFORE DELETE ON agreement_points
      BEGIN
        SELECT RAISE(ABORT, 'what an agreement took over is kept as it was');
      END;
    `,
  },
  {
    // continues: the closed order whose files a new one goes on from. An order that was stopped with its attempts used up
    // could only be closed before; now its owner may give it more.
    version: 34,
    sql: `
      ALTER TABLE orders ADD COLUMN continues TEXT REFERENCES orders(order_id);

      UPDATE orders SET pending_decision = json_set(pending_decision, '$.commands', json('["retry","fail","cancel"]'))
        WHERE state = 'blocked' AND step = 'execute' AND json_extract(waiting, '$.cause') = 'limit_reached'
          AND json_extract(waiting, '$.detail') LIKE '%The attempt limit of % is used up.%';
    `,
  },
  {
    // The worker has the service run the project's checks while it works. asked_by: such a run, on the attempt it was made in.
    // checks_not_given: why the agent of an attempt could not be given the tool for it, where it could not.
    version: 35,
    sql: `
      ALTER TABLE check_runs ADD COLUMN asked_by TEXT CHECK (asked_by IS NULL OR asked_by = 'worker');
      ALTER TABLE attempts ADD COLUMN checks_not_given TEXT;
    `,
  },
  {
    // reviews.changed_scripts (JSON): what the order had changed by then of the scripts that the project's checks run.
    version: 36,
    sql: `
      ALTER TABLE reviews ADD COLUMN changed_scripts TEXT CHECK (changed_scripts IS NULL OR json_valid(changed_scripts));
    `,
  },
  {
    // machine_settings.dashboard_port: the port of the page the service serves on this machine. 0 turns the page off, NULL is the port it has by default.
    version: 37,
    sql: `
      ALTER TABLE machine_settings ADD COLUMN dashboard_port INTEGER CHECK (dashboard_port IS NULL OR dashboard_port BETWEEN 0 AND 65535);
    `,
  },
  {
    // machine_settings.language: the language the owner wants to be spoken to in, by its tag; NULL for none.
    // questions: the answers the agent offers (JSON), and the question in that language (JSON).
    version: 38,
    sql: `
      ALTER TABLE machine_settings ADD COLUMN language TEXT;
      ALTER TABLE questions ADD COLUMN choices TEXT CHECK (choices IS NULL OR json_valid(choices));
      ALTER TABLE questions ADD COLUMN text_in TEXT CHECK (text_in IS NULL OR json_valid(text_in));
    `,
  },
  {
    // A project can be removed with everything kept of it. removals: one that is under way, from its owner's word until nothing
    // is left (files, JSON: what is still to be deleted outside the database, once the rows are gone). The guards against
    // deleting let go of what belongs to such a project, and of nothing else. hidden_keys: the roots of removed projects whose
    // folder of keys was not empty, so that no agent is shown it. order_requests.closed: its request was closed there without
    // being merged; those of the cancelled orders of before are taken to be, where a program that closes them was named then.
    version: 39,
    sql: `
      ALTER TABLE order_requests ADD COLUMN closed INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0, 1));
      UPDATE order_requests SET closed = 1 WHERE order_id IN (
        SELECT o.order_id FROM orders o WHERE o.outcome = 'cancelled' AND (
          SELECT json_extract(d.settings, '$.with') FROM project_deliveries d
           WHERE d.project_id = o.project_id AND d.chosen_at <= o.updated_at ORDER BY d.rowid DESC LIMIT 1) IN ('gh', 'glab'));

      CREATE TABLE removals (
        project_id TEXT PRIMARY KEY,
        begun_at TEXT NOT NULL,
        orders INTEGER NOT NULL CHECK (orders >= 0),
        actor TEXT NOT NULL,
        caller TEXT CHECK (caller IS NULL OR json_valid(caller)),
        files TEXT CHECK (files IS NULL OR json_valid(files))
      );

      CREATE TABLE hidden_keys (
        root TEXT PRIMARY KEY,
        since TEXT NOT NULL
      );

      DROP TRIGGER journal_is_not_deleted;
      CREATE TRIGGER journal_is_not_deleted
      BEFORE DELETE ON journal
      WHEN NOT EXISTS (SELECT 1 FROM removals WHERE project_id = OLD.project_id)
        AND NOT EXISTS (SELECT 1 FROM orders o JOIN removals r ON r.project_id = o.project_id WHERE o.order_id = OLD.order_id)
      BEGIN
        SELECT RAISE(ABORT, 'the journal is kept as it was: an entry is never deleted');
      END;

      DROP TRIGGER order_events_are_not_deleted;
      CREATE TRIGGER order_events_are_not_deleted
      BEFORE DELETE ON order_events
      WHEN NOT EXISTS (SELECT 1 FROM orders o JOIN removals r ON r.project_id = o.project_id WHERE o.order_id = OLD.order_id)
      BEGIN
        SELECT RAISE(ABORT, 'an event is kept as it was: it is never deleted');
      END;

      DROP TRIGGER project_source_sets_are_not_deleted;
      CREATE TRIGGER project_source_sets_are_not_deleted
      BEFORE DELETE ON project_source_sets
      WHEN NOT EXISTS (SELECT 1 FROM removals WHERE project_id = OLD.project_id)
      BEGIN
        SELECT RAISE(ABORT, 'a set of sources is kept as it was: an acceptance adds a set');
      END;

      DROP TRIGGER project_sources_are_not_deleted;
      CREATE TRIGGER project_sources_are_not_deleted
      BEFORE DELETE ON project_sources
      WHEN NOT EXISTS (SELECT 1 FROM removals WHERE project_id = OLD.project_id)
      BEGIN
        SELECT RAISE(ABORT, 'the sources accepted before are kept as they were: an acceptance adds a set');
      END;

      DROP TRIGGER canary_cases_are_not_deleted;
      CREATE TRIGGER canary_cases_are_not_deleted
      BEFORE DELETE ON canary_cases
      WHEN NOT EXISTS (SELECT 1 FROM removals WHERE project_id = OLD.project_id)
      BEGIN
        SELECT RAISE(ABORT, 'a canary case is kept: a removal marks it');
      END;

      DROP TRIGGER draft_history_is_not_deleted;
      CREATE TRIGGER draft_history_is_not_deleted
      BEFORE DELETE ON draft_history
      WHEN NOT EXISTS (SELECT 1 FROM orders o JOIN removals r ON r.project_id = o.project_id WHERE o.order_id = OLD.order_id)
      BEGIN
        SELECT RAISE(ABORT, 'a draft is kept as it was written');
      END;

      DROP TRIGGER call_runs_are_not_deleted;
      CREATE TRIGGER call_runs_are_not_deleted
      BEFORE DELETE ON call_runs
      WHEN NOT EXISTS (SELECT 1 FROM orders o JOIN removals r ON r.project_id = o.project_id WHERE o.order_id = OLD.order_id)
        AND NOT EXISTS (SELECT 1 FROM canary_runs c JOIN removals r ON r.project_id = c.project_id WHERE OLD.call_kind = 'canary' AND c.run_id = OLD.call_id)
      BEGIN
        SELECT RAISE(ABORT, 'a run of a call is kept: its way may be removed, the run is not deleted');
      END;

      DROP TRIGGER project_deliveries_are_not_deleted;
      CREATE TRIGGER project_deliveries_are_not_deleted
      BEFORE DELETE ON project_deliveries
      WHEN NOT EXISTS (SELECT 1 FROM removals WHERE project_id = OLD.project_id)
      BEGIN
        SELECT RAISE(ABORT, 'a choice of where results go is kept as it was: a new choice adds a row');
      END;

      DROP TRIGGER order_trees_are_not_deleted;
      CREATE TRIGGER order_trees_are_not_deleted
      BEFORE DELETE ON order_trees
      WHEN NOT EXISTS (SELECT 1 FROM orders o JOIN removals r ON r.project_id = o.project_id WHERE o.order_id = OLD.order_id)
      BEGIN
        SELECT RAISE(ABORT, 'where an order worked is kept with the order');
      END;

      DROP TRIGGER order_requests_are_not_deleted;
      CREATE TRIGGER order_requests_are_not_deleted
      BEFORE DELETE ON order_requests
      WHEN NOT EXISTS (SELECT 1 FROM orders o JOIN removals r ON r.project_id = o.project_id WHERE o.order_id = OLD.order_id)
      BEGIN
        SELECT RAISE(ABORT, 'what became of a request is kept with the order');
      END;

      DROP TRIGGER series_are_not_deleted;
      CREATE TRIGGER series_are_not_deleted
      BEFORE DELETE ON series
      WHEN NOT EXISTS (SELECT 1 FROM removals WHERE project_id = OLD.project_id)
      BEGIN
        SELECT RAISE(ABORT, 'a series is kept with its orders');
      END;

      DROP TRIGGER series_orders_are_not_deleted;
      CREATE TRIGGER series_orders_are_not_deleted
      BEFORE DELETE ON series_orders
      WHEN NOT EXISTS (SELECT 1 FROM orders o JOIN removals r ON r.project_id = o.project_id WHERE o.order_id = OLD.order_id)
      BEGIN
        SELECT RAISE(ABORT, 'an order stays in its series');
      END;

      DROP TRIGGER series_after_is_not_deleted;
      CREATE TRIGGER series_after_is_not_deleted
      BEFORE DELETE ON series_after
      WHEN NOT EXISTS (SELECT 1 FROM orders o JOIN removals r ON r.project_id = o.project_id WHERE o.order_id = OLD.order_id)
      BEGIN
        SELECT RAISE(ABORT, 'what an order depends on is kept as it was placed');
      END;

      DROP TRIGGER agreement_points_are_not_deleted;
      CREATE TRIGGER agreement_points_are_not_deleted
      BEFORE DELETE ON agreement_points
      WHEN NOT EXISTS (SELECT 1 FROM orders o JOIN removals r ON r.project_id = o.project_id WHERE o.order_id = OLD.order_id)
      BEGIN
        SELECT RAISE(ABORT, 'what an agreement took over is kept as it was');
      END;
    `,
  },
  {
    // What came of trying a project's commands (`vigivela checks find`) is kept, with the reason of each that did not
    // pass: until now it was gone with the terminal, and a project whose tests cannot run here looked ready.
    version: 40,
    sql: `
      CREATE TABLE project_check_tries (
        try_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects (project_id),
        started_at TEXT NOT NULL,
        ended_at TEXT NOT NULL,
        problem TEXT,
        results TEXT NOT NULL CHECK (json_valid(results))
      );
      CREATE INDEX project_check_tries_by_project ON project_check_tries (project_id);
    `,
  },
  {
    // The two looks at a result are made at once: looks_run marks the calls of one such run, so that the limit of a
    // subscription counts them as one try. Null on every other call and on those made before.
    version: 41,
    sql: `
      ALTER TABLE role_calls ADD COLUMN looks_run TEXT;
    `,
  },
  {
    // The step of an attempt at the work: whose model was meant and the effort it was asked with. Null on every other
    // call and on those made before.
    version: 42,
    sql: `
      ALTER TABLE attempts ADD COLUMN meant_for TEXT;
      ALTER TABLE attempts ADD COLUMN effort TEXT;
    `,
  },
];

export const LATEST_MIGRATION: number = MIGRATIONS.at(-1)?.version ?? 0;
