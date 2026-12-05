# [BE] getBalance leaves savings pots in other currencies out of `reserved`

**Type:** Task
**Priority:** Low
**Tracker:** none (local markdown)
**Size:** half a day

## Context

`getBalance` reports `reserved`, the money held in savings pots inside bank accounts ([design](../plans/2026-12-05-reserved-balances-design.md)). Pluggy sends each pot's money as `availableAmounts[]`, one element per currency, so a pot can hold money in a currency other than its account's.

The first cut folded pot currencies into the single-currency check in `summarize`. A review of the change found the cost: one pot in USD made the whole `getBalance` call fail, `cash` included, over a figure that did not exist the day before. The fix taken for now is the simplest one. `reserved` sums only the pots in the account's own currency, and the check looks at accounts again, as it did before reserved balances existed.

That leaves a gap. A foreign-currency pot is now missing from `getBalance` with nothing in the response saying so. The tool description says so, and `getAccounts` still lists the pot with its currency, but a caller reading only the `getBalance` figures would understate what the user holds.

No connection observed on 2026-12-05 holds a non-BRL pot, so the gap is theoretical today.

## Where to look

`addReserved` and `currenciesIn` in `src/core/balance.ts`, `formatSummary` in `src/mcp/tools/balance.ts`, and the `GET_BALANCE_DESCRIPTION` text. `getInvestments` already returns `totals` grouped by currency, which is the precedent for any shape that carries more than one currency.

## Options

1. **Report foreign pots beside `reserved` (recommended).** Keep `reserved` as a string in the summary currency and add `reservedOtherCurrencies: [{ currency, amount }]`, present only when such a pot exists. Nothing is converted, nothing is summed across currencies, and nothing disappears. The call never fails over a pot.
2. **Make `reserved` a per-currency list.** `reserved: [{ currency, amount }]` always. Uniform, but it complicates the common single-currency case and breaks the symmetry with `cash`, `invested` and `loans`, which are strings. It also changes a field that has already shipped.
3. **Keep the current behavior.** It is acceptable while every observed pot is in BRL. Revisit when one is not.

Failing the call, the first cut's behavior, is not on the list. A figure added for completeness must not be able to remove the figures that were already there.

## Acceptance criteria

* A pot in a currency other than its account's never makes `getBalance` return an error.
* The `getBalance` response says how much is held in foreign-currency pots, per currency, or the tool description explains where to find it.
* No amount in one currency is ever added to an amount in another.
