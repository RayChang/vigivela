# A running service is found: checklist

Asked for by the user on 2026-12-26 as 0.5.2, after each of their commands had ended with "The service did not start within 10000 ms" though a service was running. Branch `bugfix/find-running-service`, from `24de00b`.

## The fault

The place of the socket follows the environment (`XDG_RUNTIME_DIR`, `VIGIVELA_RUNTIME_DIR`; `src/core/paths.ts`), the lock follows the state directory. After the update to 0.5.1 the service had been started by a script with an emptied environment, so it listened in `/tmp/vigivela-<uid>`. A terminal, which has `XDG_RUNTIME_DIR`, looked elsewhere, started a second service, which met the lock and ended with code 7, and waited 10 seconds for nothing. The specification asks for more: "A second client must discover the existing service."

## Checklist

- [x] 1. The service writes its process ID and socket to `service-address` in the state directory once it listens, and removes it when it stops (`src/core/service-address.ts`). A new service removes what a killed one left.
- [x] 2. A client that finds nothing at its own place looks there (`probe`, `src/client/client.ts`); all requests of the command then go there, `service status` and `service stop` too.
- [x] 3. A start that met the lock is tried again every half second within the 10 seconds: a service that is stopping holds the lock for a moment longer than it answers (an open item since 0.5.0).
- [x] 4. Where none answers in time and a start met the lock, the command says that a service is running, and which or how to find it. A second `service run` names the first.
- [ ] 5. Verifier (fresh context), then the whole suite on Linux and on the Mac.

## Notes

- The client's own place comes first, so nothing changes where the service is there; the address is read only when none answers.
- The address is relied on only where the socket's directory belongs to this user alone, and only where the service that answers names the same state directory: a killed service leaves its address behind, and its directory may be in a shared `/tmp`. The control token goes out only after that check.
- It is no secret and holds none. The state directory is private to the user and hidden from every walled process, so a walled process learns nothing new.
- No new service start in a drill: two existing tests of `test/integration/service.test.ts` were extended. Both were red before the change, the first with the very message the user saw.

## Results

- Verifier with a fresh context: PASS. 26 starts at the same moment from two environments gave one service each; after a kill both environments start one again; a socket of another service gets the health request without a token and is not used; a service that hangs is told as such after 2 s and no second one is started. Put right: a pipe in the place of the address held every command (only the owner can put one there).
- Left, as it can only come from the update itself: where a service of 0.5.1 or older runs elsewhere, `service stop` says "No service was running" and `service status` that none is running at its own place; any other command names the running one after 10 s.
- `vigivela wait` across a restart in another environment was read, not run.
- With the released 0.5.1 running without `XDG_RUNTIME_DIR` and the new client in an environment that has it: the client says after 10 seconds that a service is running elsewhere and that `service.log` names its process; after that process was ended, the next command started the service at once. With the new service, clients of both environments find it.
