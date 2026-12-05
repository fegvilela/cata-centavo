# Research: Reserved balances on bank accounts

- **Slug:** `2026-12-05-reserved-balances-probe`
- **Date:** 2026-12-05
- **Status:** complete
- **Triggered by:** Mercado Pago "cofrinhos" missing from `getBalance` and `getAccounts`.
- **Informed:** [`2026-12-05-reserved-balances-design.md`](../plans/2026-12-05-reserved-balances-design.md)

## Question

Where does Pluggy put goal-based savings pots ("cofrinhos", "caixinhas") on a bank account, what shape do they arrive in, and are they already counted in the account's `balance`?

## Method

A read-only probe against five live connections: `POST /auth`, then `GET /accounts?itemId=` per connection. Only structure and the relation between totals were recorded here. Names, identifiers and amounts stay out of this repository.

## Sources

### [Retrieve an account](https://docs.pluggy.ai/reference/accounts-retrieve)
- **Authors / Org:** Pluggy
- **Type:** vendor doc
- **Accessed:** 2026-12-05
- **Relevance:** high
- **What this contributed:** `hasReservedBalance` (boolean | null): "Whether the account has any active reserved balances ('saldo reservado'), such as goal-based savings ('caixinhas') or judicial holds". `reservedBalances` (object[] | null): "Only present when hasReservedBalance is true and the institution exposes the data". No element schema is documented. `balance` is "Funds of the account"; nothing says whether reserved balances are inside it.

### [Account balance](https://docs.pluggy.ai/en/reference/account/account-balance-get) and the [changelog](https://docs.pluggy.ai/en/changelog)
- **Authors / Org:** Pluggy
- **Type:** vendor doc
- **Accessed:** 2026-12-05
- **Relevance:** medium
- **What this contributed:** v2026.06 introduced "Open Finance: support for reserved balances". `closingBalance` is `balance + blockedBalance`, so held amounts sit outside `balance`. At Itaú and Banco do Brasil `balance` already includes the automatic investment, so `automaticallyInvestedBalance` is not additive.

## Observations

1. `reservedBalances` lives under `bankData`, alongside `hasReservedBalance`, on every `BANK` account observed. Credit card accounts have `bankData: null`.
2. Three states appear, and they must stay distinct:

   | `hasReservedBalance` | `reservedBalances` | Meaning |
   |---|---|---|
   | `null` or `false` | `null` | no reserved money, or the institution does not say |
   | `true` | non-empty array | pots reported with amounts |
   | `true` | `[]` | the institution says money is reserved but does not expose it |

   Per institution: Mercado Pago reports pots with amounts; Nubank reports `true` with an empty list; PicPay reports `null`; Neon and BTG report `false`. At both Nubank and PicPay the pots surface through `/investments` as CDB positions instead, which the account holder confirmed against the banking apps. The third state therefore does not mean money is missing: it can mean the money is reported through another endpoint.
3. Entry shape, identical across all six entries on the account that reports them:

   ```json
   {
     "name": "string, absent on one entry",
     "identification": "UUID string",
     "availableAmounts": [
       {
         "amount": 0.0,
         "currencyCode": "BRL",
         "remuneration": {
           "indexer": "CDI",
           "rateType": "EXPONENCIAL",
           "calculation": "DIAS_UTEIS",
           "ratePeriodicity": "ANUAL",
           "postFixedIndexerPercentage": 1.2
         }
       }
     ]
   }
   ```

   `name` can be missing: the app's default pot carries none. `availableAmounts` is an array, one element per currency. `postFixedIndexerPercentage` is a fraction: `1.2` means 120% of CDI.
4. **Reserved amounts are not included in `balance`.** On the account that reports pots, their sum is about sixteen times the account's `balance`, so they cannot be part of it. Ignoring them hides most of the money on that account.
5. Reserved pots are not investments. The same connection's `/investments` returns a CDB position that the account holder confirmed is a separate holding from every pot.
6. `automaticallyInvestedBalance` equals `balance` on every account observed. It describes the same money and is not a third figure.

## Synthesis

Reserved pots are money the user holds at the institution, earmarked and usually remunerated against CDI, reported outside `balance`. They belong beside `cash`, never inside it, and they must not be read from `/investments`. Institutions disagree on where pots go: Mercado Pago puts them in `bankData.reservedBalances`, Nubank and PicPay in `/investments`. Reading both endpoints covers all three without overlap. The "reserved but not exposed" state should reach the caller as a stated fact on the account, not as a zero and not as an alarm.

## Downstream uses

- [`2026-12-05-reserved-balances-design.md`](../plans/2026-12-05-reserved-balances-design.md)
