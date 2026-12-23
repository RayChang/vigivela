An order now ends as something you only take in. You place it, answer what is unclear, and meet it again as a finished result on a branch of its own, or as a request at GitHub or GitLab that you merge. With one yes at `vigivela init`, Vigivela starts, checks and delivers by itself in between.

Nothing changes for a project you registered before, until you run `vigivela init` in it again.

## New

- **A branch for each order.** In a project under git each order works in a directory and on a branch of its own. Nothing of yours changes meanwhile, and an order can start while another waits to be taken in. `vigivela take` brings a result into your main line.
- **Requests, with plain git.** Vigivela can push the branch with the login you already have. At GitLab the request is opened with the push; at GitHub you get a link that opens the page filled in, and press the button. `gh` and `glab` are used only if you name them (`vigivela config delivery`). Where git needs a password, the order waits and `vigivela push` lets git ask you itself. Before anything is sent it is searched for keys and passwords.
- **Vigivela may start, check and deliver by itself.** You are asked for it at `vigivela init`. Two evaluators then look at each result, the second one with a stronger model or more effort, and both are first tried on known faults. What nobody could confirm is told in the request, with how to try it. What is known to fail is never delivered. The merge stays yours.
- **Placing an order in one go.** `vigivela submit` stays in the terminal until the work starts: it asks what is unclear and shows the order as a form. `--form` prints an empty form, and `--file` places a filled one. Files you list under "Do not touch" are not changed.
- **`vigivela open`** starts the page of a finished result, so that you can look before you take it in. **`vigivela fault`** tells a fault you found afterwards. **`vigivela numbers`** shows how many of the last ten orders went without you, and how many had no fault.

## Fixes

- **Text cannot steer your terminal any more.** Characters that move the cursor or hide a line went to the screen as they came in `status`, `list`, `report` and before you accept checks or a policy. An agent or a file of the project could have hidden a part of what you read. This was so in every version before.
- **Programs such as npm work behind the wall on a Mac.** They ended at once, because the wall hid the computer's name.
- **A mistake in the evaluator's own way of checking no longer fails good work.** It judges by what you asked for, and says what was wrong with its way.

## Known limits

- Two evaluators can miss the same fault, and neither opens your page in a browser. Try what matters before you merge.
- The agent still runs no commands, so an order that needs a new package ends as not finished.
- Two orders that change the same lines clash when the second one is taken in. Vigivela says so and changes nothing.
- Submodules and Git LFS are not supported for orders with a branch.
- On a Mac a registered check that calls `git` fails until you let the wall show `/Library/Developer` (`VIGIVELA_WALL_READ`).

## Requirements

As for [0.2.0](https://github.com/RayChang/vigivela/releases/tag/v0.2.0), and `git` for branches and requests.

## Install or upgrade

There is no installer or released program yet. Build from source:

```sh
git clone https://github.com/RayChang/vigivela.git
cd vigivela
git checkout v0.3.0
bun install
bun run build
```

The executable is `dist/vigivela`, the CLI and the service in one file. To upgrade from 0.2.x, stop the service (`vigivela service stop`), build this version, and run it. Orders and reports are kept, and an order under way goes on. The database gets a new form at the first start, and 0.2.x cannot open it afterwards: copy the state directory first if you may want to go back.
