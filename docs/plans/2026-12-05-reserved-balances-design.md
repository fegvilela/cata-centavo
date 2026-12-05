# Reserved balances design

## Purpose

Institutions let people park money in goal-based pots inside a bank account: "cofrinhos" at Mercado Pago, "caixinhas" elsewhere. Pluggy reports them in `bankData.reservedBalances`, outside the account's `balance`. Today `wire.ts` drops `bankData` entirely, so `getBalance` and `getAccounts` report a fraction of what the user holds and nothing signals the gap. On the account that prompted this work, the pots hold about sixteen times the account's `balance`.

This design exposes that money as its own labelled figure. It answers "how much do I hold in pots, and where?" It does not compute yields, project growth, or track pot history.

Evidence: [`2026-12-05-reserved-balances-probe.md`](../research/2026-12-05-reserved-balances-probe.md).

## Decisions

1. **Reserved money is a separate figure, never part of `cash`.** ADR §14.1 already settles this class of question: `getBalance` returns cash only and reports other holdings as separate labelled figures. Pots are earmarked by the user and may be remunerated differently, so they are not fungible with the checking balance on a given day. The caller adds them if it wants to.
2. **Pots are read from `/accounts`, not `/investments`.** They are attributes of a `BANK` account, and the probe confirmed they do not duplicate any investment position.
3. **No new tool.** Pots belong to an account and are few per account. They ride on `getAccounts` and `getBalanceByAccount`, and `getBalance` gains one total. A dedicated tool would duplicate the account fan-out without adding a question it can answer.
4. **"Reserved but not exposed" is stated on the account, never zeroed and never raised as an alarm.** When `hasReservedBalance` is `true` and the list is empty or missing, the account says so, and says where else that money may already be. The probe found exactly this at Nubank, whose pots ("caixinhas") arrive through `/investments` as CDB positions. An alarm in `getBalance` would have told the caller that money was missing when `getInvestments` already counted it, and adding a guess would double-count it.

## Domain

`src/core/account.ts` gains a `reserved` field on `Account`, populated only on `type: "BANK"`, in the same way `credit` is populated only on `CREDIT`:

```ts
export type ReservedBalances =
  | { readonly status: "reported"; readonly pots: readonly ReservedPot[] }
  | { readonly status: "unreported" };

export type ReservedPot = {
  readonly id: string;              // Pluggy's `identification`
  readonly name: string | null;     // absent on the institution's default pot
  readonly amountCents: number;
  readonly currency: string;
  readonly remuneration: Remuneration | null;
};

export type Remuneration = {
  readonly indexer: string;         // "CDI"
  readonly percentOfIndexer: string; // "120", "119.9983"; decimal string, never a float
};

// Account
readonly reserved: ReservedBalances | null; // null: no pots, or not a BANK account
```

`availableAmounts` is an array keyed by currency. Each element becomes its own `ReservedPot` sharing the pot's `id`, so a multi-currency pot stays representable without a nested amounts list. Every observed pot has exactly one element.

`percentOfIndexer` is derived from `postFixedIndexerPercentage` by shifting the decimal point on its string form, not by multiplying a float. It is a rate, not money, but `1.199983 * 100` still prints `119.99830000000001`. Other remuneration shapes (pre-fixed rates, other indexers) map to `null` until one is observed.

## Pluggy boundary

`wire.ts` adds an optional `bankData` to `ACCOUNT`, declaring only the two fields read:

```ts
bankData: z.object({
  hasReservedBalance: z.boolean().nullish(),
  reservedBalances: z.array(z.object({
    name: z.string().nullish(),
    identification: z.string().min(1),
    availableAmounts: z.array(z.object({
      amount: z.number(),
      currencyCode: z.string(),
      remuneration: z.object({
        indexer: z.string().nullish(),
        postFixedIndexerPercentage: z.number().nullish(),
      }).nullish(),
    })),
  })).nullish(),
}).nullish(),
```

`mapper.ts` maps it with `toCents`, as every other amount. The wire states map as follows:

| `hasReservedBalance` | `reservedBalances` | `Account.reserved` |
|---|---|---|
| any | at least one pot with an amount | `{ status: "reported", pots }`; the list is the evidence |
| `true` | empty, missing, or unparseable | `{ status: "unreported" }` |
| any | pots listed, none with an amount | `{ status: "unreported" }`; pots exist, amounts withheld |
| `false` / `null` | empty, missing, or unparseable | `null` |

The pot list is not documented by Pluggy, so `wire.ts` parses it with `.catch(null)`. A malformed list degrades to the rows above instead of failing the whole account, which would mark the connection unavailable and take `cash` down with it.

## Aggregation

`Summary` in `src/core/balance.ts` gains `reservedCents?: number`, present only when at least one `BANK` account reports a pot in its own currency, mirroring `investedCents`. Pots in another currency are left out of the total and do not join the single-currency check, so one foreign pot cannot make `getBalance` fail; `getAccounts` still lists them. That gap and its alternatives are recorded in [`05-reserved-balances-in-other-currencies.md`](../backlog/05-reserved-balances-in-other-currencies.md). Accounts in the `unreported` state contribute nothing and are not listed (decision 4).

## Tool output

`getBalance`:

```jsonc
{
  "cash": "1200.00",
  "reserved": "5250.00",          // only when some pot is reported
  "creditUsed": "...",
  "invested": "...",
  ...
}
```

`getAccounts` and `getBalanceByAccount`, on a `BANK` account with pots:

```jsonc
{
  "balance": "800.00",
  "reserved": {
    "total": "5250.00",
    "pots": [
      { "id": "…", "name": "Emergency fund", "balance": "4000.00", "currency": "BRL",
        "remuneration": { "indexer": "CDI", "percentOfIndexer": "119.9983" } },
      { "id": "…", "balance": "1250.00", "currency": "BRL", "remuneration": { … } }
    ]
  }
}
```

An unreported account shows `"reserved": { "unreported": true }`, and the `getAccounts` description says such money may already be listed by `getInvestments`. Unnamed pots omit `name`, following the "strip only null" serialization rule. Pots sort by balance descending, then id. `total` is per account and requires one currency; a mixed-currency account reports pots without `total`.

The three tool descriptions gain one sentence each in their `Returns:` line stating that `reserved` is money held in the account's savings pots, outside `balance`, and never included in `cash`.

## Tests

- `tests/fixtures/accounts-bank-reserved.json`: synthetic, covering a named pot, an unnamed pot, a zero pot and a remuneration block. A second account in the same file has `hasReservedBalance: true` with `reservedBalances: []`.
- `tests/pluggy/mapper.test.ts`: a table over the four wire states; `percentOfIndexer` for `1.2`, `1.199983` and `1.399982`; `null` remuneration.
- `tests/core/balance.test.ts`: `reservedCents` absent with no pots, summed across accounts, kept out of `cashCents`; an unreported account adds nothing; mixed currency rejected.
- `tests/mcp/tools/`: each tool's output carries `reserved`, a zero pot keeps `"0.00"`, unnamed pots omit `name`.
- `npm run mutation` over the new mapper and balance code.

## Out of scope

- `automaticallyInvestedBalance` and `closingBalance`. The probe found the first equal to `balance` everywhere, and Pluggy documents that it overlaps `balance` at some institutions. Neither adds money the user cannot already see.
- Judicial holds and scheduled Pix. Pluggy's `hasReservedBalance` covers them too, but no observed entry is one, and they are not money the user can spend. If one appears, it will surface in `pots` with its institution-supplied name.
- Yield projections from `remuneration`.

## Open question

Should `getBalance` also report a combined `cash + reserved` figure? This design says no, per decision 1 and ADR §14.1, and leaves the sum to the caller. Revisit if agents routinely misreport "money available" by quoting `cash` alone.
