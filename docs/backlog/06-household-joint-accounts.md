# [BE] A joint account belongs to only one household member

**Type:** Task
**Priority:** Low
**Tracker:** none (local markdown)
**Size:** unknown until probed

## Context

The household feature ([design](../plans/2026-12-05-household-multi-person-design.md)) gives every connection exactly one owner: the person whose Pluggy credentials read it. A joint account (conta conjunta) has two holders, but it reaches us through whichever person connected it in MeuPluggy, so it is reported as that person's alone.

Household totals are unaffected, because the account is counted once either way. The gap shows only in a single-person view: `person: "ana"` leaves out a joint account that Fe connected, even though half of it is arguably Ana's.

If both people connect the same joint account, it arrives twice under two connection IDs. Household totals then count it twice. Nothing in the design detects that today.

## Where to look

`ownerOf` in `src/core/household.ts`, `resolvePerson` in `src/mcp/tools/person.ts`, and Pluggy's account `owner` and `taxNumber` fields, which `src/pluggy/wire.ts` does not read.

## Options

1. **Warn on duplicates only (recommended first step).** If two connections carry an account with the same institution and number, `doctor` and `listSources` say so. This is cheap, and it prevents the double count.
2. **Mark accounts as joint in config.** For example, `PLUGGY_JOINT_ACCOUNTS=<accountId>,…`. A joint account then appears under every member's `person` view, and once in household totals.
3. **Leave it.** This is acceptable while the household has no joint account.

## Acceptance criteria

- A joint account is never counted twice in household totals.
- Whatever is chosen, `getAccounts` makes clear which person's connection an account came through.
