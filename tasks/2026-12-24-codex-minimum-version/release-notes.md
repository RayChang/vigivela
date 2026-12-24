Codex CLI works again after it updates itself. 0.3.0 took version 0.179.0 of Codex and no other, so an update to 0.180.0 left you with "is not the qualified version".

## Fixes

- **Codex CLI 0.179.0 or later is taken**, not only 0.179.0. Reports and records name the version that did the work.
- **A Codex that was too old is looked at again once you have updated it.** The service went on naming the version it had found when it started, until it was restarted.
- **News from a later Codex no longer ends an order.** A message that only informs is passed over. One that tells of an action beside the tools Vigivela gives is refused as before.

## Known limits

- A whole turn of the real Codex 0.180.0 was run against a stand-in for OpenAI. No order was run with it on a subscription before this release; 0.179.0 has done so on Linux and on a Mac.
- A Codex that is already in use stays until the service stops, also when you update it meanwhile: `vigivela service stop`, and the next command starts it with the new one.

The rest is as in [0.3.0](https://github.com/RayChang/vigivela/releases/tag/v0.3.0), and so are the requirements.

```sh
git fetch --tags
git checkout v0.3.1
bun install
bun run build
vigivela service stop
```
