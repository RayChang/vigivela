# Proposed for the specification (0.5.2)

`docs/` changes only with the user's agreement: **asked for, not given yet**. In `docs/vigivela-implementation-spec.md`, "Runtime and ownership", after "A second client must discover the existing service.":

> The service therefore writes its process ID and its socket to `service-address` in the state directory while it listens; a client that finds no service at the place its own environment names looks there, and uses it only where the socket's directory belongs to the user alone and the service that answers uses the same state directory.
