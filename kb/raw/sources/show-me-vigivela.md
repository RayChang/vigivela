Vigivela Delivery workflow Acceptance roles Task breakdown Release stages

# From request to delivery

Hand a request to Vigivela and close the conversation. When you return, the same order shows what was delivered, the evidence, or the decision it needs from you.

Example order · Full-stack engineering

“Let managers assign an owner from the work order screen.”

Deliver a database change, an assignment API, a management interface, and acceptance evidence.

## How an order moves through the system

The CLI, web UI, and host plugins share a background service. SQLite stores revisions, authorization, and progress so another interface can pick up the same order.

### Submit a request

Keep the original wording, source, and project.

### Define acceptance

Read the project rules and draft a WorkOrder.

Clarification → back to drafting

Who may assign an owner? Save the question for someone authorized to decide.

### Authorize work

Confirm the scope, available capabilities, and budget for this revision.

### Run in the background

Dispatch the work and save progress. After an interruption, check which actions completed.

Limit reached → await a decision

Keep the evidence when retries or budget run out. An authorized person can continue or close the order.

### Check each criterion

Match artifact versions and test results against the order.

### Pass → deliver

The DeliveryReport records outcomes, evidence, costs, and limitations.

Failed check → return for correction

Identify the failed criterion. Rework within the remaining authorization and budget, then verify again.

If a required host or external service is offline, retain the reason for waiting. Success, failure, and cancellation each produce a closure report.

## Who sets the standard and who accepts the work?

Follow one project rule from the original request to the evidence used for acceptance.

### Project owner or requester

Specify that only managers may assign an owner and that the same owner must appear when the order is reopened.

### Intake tool

Find the applicable specification. Record three criteria for this revision: managers can assign, ordinary members are denied, and the assignment survives reopening.

### Executor

Implement the database, API, and UI changes. Return the tested version, test results, and a record of the actual operation.

### Vigivela engine

Check each criterion against the tested version and evidence. Route conditions requiring judgment to the designated reviewer.

Pass

All three conditions pass on the same version. Attach the evidence to the report.

Return for correction

The screen shows success, but the order reopens as “Unassigned.” The persistence criterion failed.

## How could an order break down into tasks?

Under discussion

In this proposed sequence, each task supplies a deliverable the next task needs. The final check exercises the entire user operation.

### Persist the owner

Store the relationship between an order and its owner. Handle existing orders without an assignment.

Check · Read back the same owner after saving

### Implement the assignment API

Check the caller’s permissions before changing the owner.

Check · Reject ordinary members and preserve the original value

### Connect the management UI

Let a manager select an owner and submit the assignment. Display the outcome returned by the API.

Check · Show an error when the save fails

### Verify the whole order

Assign as a manager, reopen the order, and check permissions with an ordinary account.

Deliver · End-to-end results for the same version

How is a model selected? One option is for configured APIs and hosts to report available capabilities, then select by task and budget. Tools can run existing tests directly.

When would TDD help? For API permissions, first write a failing test showing that an ordinary member cannot assign an owner. Implement the check until the test passes.

What should be retried? If the API correctly returns an error but the UI reports success, fix the UI, retest the affected criteria, and exercise the whole flow again.

## Release stages

M1 Reliable local delivery

Verify intake, takeover, and delivery with the CLI, local web UI, model API, and one real host.

M2 Multiple sources and overnight work

Add Jira and scheduled scans. Verify capacity controls, budgets, missed-event recovery, and overnight recovery.

M3 Improve the workflow using outcomes

Link later observations to the original order, compare approaches, and integrate Sentry within the authorized data scope.

Product scope follows the Vigivela v1.0 draft PRD. Work order assignment illustrates the workflow.
