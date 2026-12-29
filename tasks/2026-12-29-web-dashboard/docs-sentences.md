# Sentences of `docs/` that this version changes

Agreed by the user on 2026-12-29 ("前三項照建議定案", then "訂單標題和 AI 的問題可以附中文"). 1 to 5 are in the PRD on this branch. 6 to 9 say what the program does, so each goes in with the slice that makes it true.

## PRD

1. **R03, its name.** "CLI and plugin access to the same order" becomes "The CLI, the plugin and the page work on the same order". "Both interfaces use" becomes "All of them use".
2. **R03, last sentence.** "A web interface is deferred beyond the first release." becomes: "A page that the service serves on its own machine shows the projects and their orders, says what to do next where an order waits for a person, takes that decision, and adds or removes a project. Placing an order stays with the CLI and the plugin."
3. **R02, at its end.** New: "The owner can remove a project. Its orders, finished or not, and every record of them are deleted for good, after a warning that counts them. The project's folder, its branches and its requests at a remote are left as they are. One line stays: which account removed a project, when, and how many orders it had."
4. **R08, at its end.** New: "Removing a project is the only act that deletes records of orders."
5. **Section 6, after "Record an unknown per-order subscription cost when it cannot be determined."** New: "What the usage would cost at the provider's list prices may be shown beside it, named as a conversion and never counted as a cost."

## Implementation specification

7, and the rows `dashboard`, `projects` and `config dashboard` of 8, are in since slice 1, with a paragraph on the page and the setting in "Machine settings". That `page` joins the interface names, what it decides, and the row `config language` are in since slice 3.

6. **The journal.** "which is never changed or deleted" becomes "which is never changed, and is deleted only with the project it belongs to, when the owner removes that project".
7. **Control token.** `page` joins the interface names. New paragraph after it, "The page's key": what section 2 of `design.md` says, in short.
8. **Commands.** New rows: `vigivela dashboard`, `vigivela projects`, `vigivela project remove`, `vigivela config dashboard`, `vigivela config language`.
9. **The request.** "`gh` and `glab` are used only where the owner names them." becomes "`gh` or `glab` is proposed where it is installed and logged in and fits the remote, and used only where the owner agreed to it or named it." The user's words of 2026-12-29.

Not yet agreed, to be asked at the end:

10. **Commands, `vigivela open`.** "Have a look at a result that waits to be taken in" becomes "Have a look at a result that waits to be judged or to be taken in". The page tells an owner who has to judge a result to try it first, and the command refused at that moment; it opens it since slice 3's check. Agreed with the release (2026-12-29).

`AGENTS.md` stays as it is: "Preserve existing IDs, authorizations, evidence and reports" is about migrations, and the migration deletes nothing.
