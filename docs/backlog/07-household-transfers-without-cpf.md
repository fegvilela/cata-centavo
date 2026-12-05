# [BE] Transfers between household members that carry no CPF are not recognized

**Type:** Task
**Priority:** Low
**Tracker:** none (local markdown)
**Size:** half a day to a day, depending on the option

## Context

The household feature ([design](../plans/2026-12-05-household-multi-person-design.md)) recognizes money moving between members by the counterparty's CPF: the receiver on an outflow and the payer on an inflow. Some transfers between members never carry a CPF, so they still count as spending on one side and income on the other in household totals:

- cash handed over, then deposited;
- one member paying the other's credit card bill from their own account, when the bank reports it without `paymentData`;
- PIX or TED rows where Pluggy sends no `payer` (the Task 0 probe measures how often this happens);
- one member using a card issued in the other's name, which the bank reports on the card holder's statement.

Each of these inflates both `spent` and `received` in household totals by the same amount. Net cash flow is unaffected.

## Where to look

`isHouseholdTransfer` and `counterpartyOf` in `src/core/household-transfer.ts`. The matching heuristic already used for totals in `getHouseholdTransfers` (`src/mcp/tools/household-transfers.ts`) pairs an outflow and an inflow by amount and date.

## Options

1. **Manual marking (recommended).** A `setHouseholdTransfer(transactionIds)` tool records the decision in `data.db`, the same way `setCategory` records an override. It is retroactive, deterministic and cheap.
2. **Pair by amount and date.** Reuse the `getHouseholdTransfers` heuristic to exclude matched pairs from totals. It needs no input from the user, but it can exclude a genuine expense that happens to match a transfer.
3. **Leave it.** This is acceptable if the probe shows the payer is almost always present.

## Acceptance criteria

- A transfer that the user marks, or that is matched, is excluded from household totals and listed by `getHouseholdTransfers`.
- Nothing is excluded without either a CPF match or an explicit decision by the user, unless option 2 is chosen knowingly.
