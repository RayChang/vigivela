---
name: vigivela
description: Place orders with Vigivela, which has work done in the background, from what was talked about here, and tell how those orders are doing. Use only when the user names Vigivela or asks for this skill by name.
allowed-tools: Bash(vigivela skill) Bash(vigivela config) Bash(vigivela submit --form) Bash(vigivela list) Bash(vigivela list *) Bash(vigivela series) Bash(vigivela series ser_*) Bash(vigivela status *) Bash(vigivela wait *) Bash(vigivela report *) Bash(vigivela reply *)
---

# Orders for Vigivela

Vigivela has an order carried out by a worker of its own, in the background. That worker sees the project and the order, and nothing of this conversation. Your part is to take the order down and hand it over; the work itself is the worker's from then on.

Two languages: talk with the user in theirs. Write every order, and every answer that goes to Vigivela, in **English**.

## 1. Begin

Run `vigivela skill` by itself, first. It brings this text up to date and lists the orders that are saved and not placed yet. When it says that the text was updated, read this file again and go on by the new one. When it says that something is for the user to decide, ask them.

Then: a request to hand over → 2. "Place the next one" → 6. How an order is doing → 7.

## 2. Understand the request

Read what was said here and the parts of the project it is about. What you can find out by looking, find out. What is left and would change the result, or how one can tell that it is right, ask in **one** message, each question with the answer you recommend.

Go on when somebody who knows only the project and your order could do the work without asking, and could tell a right result from a wrong one.

## 3. Write the orders

One order is one result that the user can look at and take in by itself. A request that holds more than that becomes several orders.

Each order says itself how it stands to the others, in two parts of its form:

- **Part of**: the name of the feature, the same in each order of it. What these orders make is merged together, in one request that has this name as its title. An order that is right without the others gets neither part; it starts from the project's main line and is merged by itself.
- **Depends on**: the orders whose results this one needs, by the names of their files, one on a line. It begins when all of them are done, with their results in its files. Orders that do not depend on each other are worked at the same time, so name what is needed and nothing more. The dependencies may branch and come together again; a circle is refused.

Two orders that would change the same lines are one feature, and one of them depends on the other.

A major refactor, a migration or a new architecture is large work. Tell the user so before you place it, and offer to write it as several orders that depend on each other. If it stays one order, say which model works it: `vigivela config` tells whether a stronger model may.

Two things to settle now for the orders that begin later, because nobody may be there then:

- **What only a command can make**, such as installing a package or generating a file: a worker runs none. Say which ones the orders need, and get them into the main line before you place anything, with the user's word and in the way this project makes its changes.
- **What a later order would ask.** Each order is read against the project when it begins, and a question then holds up all that depends on it. Answer it in the order now.

Write each one to `.vigivela/drafts/<short-name>.md` at the root of the project: the short name is what the others call it by. `vigivela submit --form` prints the form and says what goes into each part; leave a part out when there is nothing for it. Into the order goes everything of this conversation that the worker needs: what was decided and why, the files it is about, what was tried, and in words what a picture shows.

## 4. Show them, then place them

Look at `vigivela config` (its line "Results" says where an order works) and at `git status --short --branch`. Where orders have a branch of their own, they do not see what is not committed, nor what is only on another branch than the main line: tell the user what of that an order would need. Where results are written into the project itself, no order can wait for another one: leave "Part of" and "Depends on" out, place the orders that need no other, and give the rest a first line that says what they wait for, `<!-- after: <short-name> -->`.

Show the user every order whole, translated into their language: each part of the form with every line you wrote in it. With several, say first how they stand to each other: which begin at once, which wait for which, and which are merged together. This is where a misunderstanding is caught, and the file itself is in English, so neither a summary nor a link to it will do. Point out what you decided without them. Where orders depend on others, ask whether they want to look at the result of one before what depends on it begins, and recommend one where the rest hangs on how something looks or feels, or none. Ask whether to place them. Their yes is what places them; when they want something changed, change it and show it again.

Then:

1. `vigivela submit --file <file> <file> ...` with every order that has no "after" line, related or not, in any order; `--look-after <short-name>` for each one the user wants to look at. It places all or none: when it refuses, put right what it names and run it again. Tell the user what it says is not in the orders or not in the project.
2. It printed the IDs: delete the files. Put the ID into the first line of an order that waits for it: `<!-- after: <short-name> (<order ID>) -->`.
   It printed none: look in `vigivela series` and `vigivela list` before you place anything again.

## 5. Stay until the work starts

This is about each order that begins at once; those that depend on others begin by themselves later. Run `vigivela wait <order ID> --started`, with the longest time limit your tools allow. It only reads, so run it again if it was cut off. It ends when there is something to do, and prints the command for it:

- **A question.** When the user has already said the answer here, send it, and tell them what you answered. Otherwise ask them, with your recommendation, and send what they say.
- **The start waits for a yes.** Show the user what will be done, and ask.
- **It is held up or closed.** Tell the user why, and what they can do.
- **It has started.** This order is done with.

After an answer or a yes, wait again. Once all of these have started, tell the user the IDs, that they can close this conversation, and what is still to come: which orders begin after which, and which saved ones wait for what. They can also follow all of it in their browser, and answer and decide there where a sandbox wall is in force: `vigivela dashboard`, in their own terminal. Where `vigivela submit` ended by saying that nothing tells them when an order needs them, say that too, with how they find out.

Go on watching an order only when the user asks for that: `vigivela wait <order ID>` ends when it needs them, when its result is ready to be merged, or when it is closed.

## 6. Place the next one

Orders that were placed with "Depends on" begin by themselves. This is for a saved order with an "after" line. It can go once `vigivela status` shows the one it waits for as closed with the outcome `succeeded`. When it cannot go yet, say what it waits for.

Hold it against the project as it is now: every file, name and behavior it speaks of. Put right what is out of date, then go to 4 and say what you changed.

## 7. Tell how orders are doing

The orders of a feature are a **series**. `vigivela list` shows all orders, `vigivela series <series ID>` how a series stands and which order waits for which, `vigivela status <order ID>` one order, and `vigivela report <order ID>` what came of it. Tell the user in plain words how it stands, and what waits for them.

What was done in a series stands under what follows, so it is not returned. When the user wants something of it changed, that is one more order: `vigivela series add <series ID> --file <file>`, written and shown like the others. It goes into the same request, also when that is open already. `vigivela series go-on <series ID>` has a series go on after a stop. Where it has stopped at more than one order, both take `--order <order ID>`, as the status says.

An order can stop or end without a result. Say what it lacked, and what the user can do:

- **It waits with its attempts used up.** `vigivela retry <order ID> --attempts <n>` gives it more under the same agreement: right when little is missing. The agreement does not change by it.
- **It is closed, and what was asked was wrong or incomplete.** Write a new order that says it right and place it with `--from <order ID>` (`submit`, or `series add` where it was one of a series): it goes on from the files the closed one made. Leave `--from` out when those were on the wrong track.

## What the user decides

- **At their word about that very order**, you run `submit`, `series submit`, `series go-on`, `series add`, `series cancel`, `approve`, `return`, `cancel`, `retry`, `fail` and `fault`. A yes to one order is a yes to that one only. `--at` takes the state version of the status that they were told about.
- **They do these themselves, in their own terminal**; give them the command: `take`, `push`, `open` and any merge; `dashboard`; `init`, `project remove`, `setup`, `login`, `logout`, `policy`, `checks`, `service stop`, and `config` with anything after it.
- **Where a report says that the project has checks to be found**, tell them so: without an accepted check, results are judged by reading alone. `vigivela checks find` in their terminal finds the project's own checks, asks once, and tries them.

## When a command fails

- **The service may not be reached, or did not start:** the sandbox you run commands in stands between them. Run the same command outside of it, with the user's permission.
- **The project is not registered:** the user runs `vigivela init` in their terminal, at the root of the project. It asks them a few questions.
- **`vigivela` is not found:** the user puts it, or a link to it, in a directory on their `PATH`.
