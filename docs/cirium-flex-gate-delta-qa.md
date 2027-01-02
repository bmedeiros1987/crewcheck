# Cirium Flex departure gate: isolated compatibility test

The existing Cirium Flex [response contract](https://developer.flightstats.com/api-docs/flightstatus/v2/flightstatusresponse)
documents optional `includeDeltas`. The `DGT` text delta provides prior/new
departure gates and the UTC time the data provider applied the change. This is
not a physical observation, proof of partner redistribution rights, or a
substitute for the current custom source contract.

The isolated inspector binds the delta to the unique current roster occurrence
including origin local date, route, and exact scheduled instant. It rejects
first assignment, deletion, arrivals, replay/ambiguity, stale/future or
receipt-only timestamps, out-of-order linkage, and a delta inconsistent with
the snapshot. Tests use a synthetic gate change on the LA3556 identity.

Radar and push do not import or invoke the inspector. The existing provider
requests, permissions, quotas, and channels are unchanged. Before integration,
verify the existing plan's entitlement and incremental cost and obtain an
authorized real sample. Production remains OFF; the next gate is exact
authenticated navigation and a single closed-app notification on each device.
