# Household: several people, one view — design

**Date:** 2026-12-05
**Status:** proposed

## Intent

A couple runs one financial life on separate bank accounts, each under their own CPF and their own Pluggy account. They want cata-centavo to answer for the household by default ("how much did we spend on food in November", "how much do we have") and for one person when asked ("how much did *she* spend").

Money moving between the two of them is not spending and not income for the household. It must drop out of household totals, yet stay retrievable, because "how much did one of us send the other this month" is a question they ask.

## Goals

- Several people configured in one server, each with their own Pluggy client ID, secret, connection IDs and CPF.
- Every tool answers for the household by default, with one combined total.
- An optional `person` filter on every tool that lists or aggregates across connections.
- Results tied to an account or connection say whose it is.
- Transfers between household members are excluded from household spending and income, and counted normally in a single-person view.
- A dedicated tool returns those transfers: total per direction, plus the rows, capped.
- Today's single-person configuration keeps working unchanged.

## Non-goals

- Joint accounts with two holders. Such an account belongs to whichever person's Pluggy account it was connected through.
- Splitting expenses or settling who owes whom.
- Per-person categories or rules. Categories, overrides and closing days stay shared by the household.
- Recognizing a household transfer that carries no CPF, such as cash, or a card payment made with the other person's card.

## Anti-goals

- **A combined total that counts a transfer between the two people as spending on one side and income on the other.** That inflates both figures, and it is the failure this design exists to prevent.
- **A transfer that disappears for good.** Every excluded transfer must be retrievable.
- **The agent doing the sum.** Combined figures are computed in code, never left to the model (this is why "two servers" was rejected).
- **A single-person user seeing any change.** That covers configuration, `init` and `doctor` output, tool outputs, the tool list, tool parameters and tool descriptions. Legacy-mode UX stays exactly as it is today, which is also what keeps the change acceptable upstream.

## Constraints

- Configuration comes from environment variables only (ADR §4). No `.env` file and no config file.
- One Pluggy app cannot hold another person's MeuPluggy login. The user tried this and it failed, so each person brings their own client ID and secret.
- Derive, don't store. Who owns a connection, and whether a row is a household transfer, are computed at read time from config plus cached rows. Neither is a column.
- `src/core/` stays free of `pluggy/`, `storage/` and `mcp/` imports.
- Money never passes through a JS `number` except as integer cents (as today).
- The repo is public. No real CPFs, names or amounts in fixtures, tests or docs. Synthetic CPFs only, ideally ones with invalid check digits so they can't belong to anyone.

## Approaches considered

### Where the people come from

| | Approach | Trade-off | Decision |
|---|---|---|---|
| A | One Pluggy app holds every person's MeuPluggy connections | Zero code change | **Ruled out.** The user tried it, and Pluggy refuses a second person's MeuPluggy login |
| B | Several credential pairs, one per person, in one server | Medium change: config, client wiring, `init` and `doctor`, tool params | **Chosen** |
| C | One server per person, with the agent combining the results | No code change | **Rejected.** The model would add up money, and household transfers would be double-counted |

### How the config describes people (chosen: 1a)

- **1a: per-person suffixed variables (chosen).** `PLUGGY_PEOPLE=fe,ana`, then `PLUGGY_CLIENT_ID_FE`, `PLUGGY_CLIENT_SECRET_FE`, `PLUGGY_ITEM_IDS_FE` and `PLUGGY_CPF_FE` for each person. It is backward compatible (no `PLUGGY_PEOPLE` means today's variables), and each missing variable gets its own message in the style of `config.ts`.
- 1b: one JSON variable. Rejected: a single misplaced quote breaks the whole config with a vague error, and the secrets would sit escaped inside JSON in the MCP client config.

### How a household transfer is recognized (chosen: 2a)

- **2a: the counterparty's CPF belongs to a household member (chosen).** The CPF list comes from config. This is deterministic and cheap, and it reuses the digits-only document we already store.
- 2b: pair an outflow on one person's account with a matching inflow on the other's. Rejected: fees, settlement delays and repeated amounts make it heuristic.

### How results are scoped (chosen: option 2)

1. Household totals only, with person visible only in `listSources`. Rejected: they want "what did she spend".
2. **Household by default, an optional `person` filter, and `person` on per-account results (chosen).**
3. Household total plus a split in every answer. Rejected: every answer gets longer to serve an occasional question.

## Design

### 1. Configuration (`src/config.ts`)

`Config` changes from one credential pair and a flat ID list to a list of people:

```ts
type Person = {
  readonly name: string | null;     // null only in single-person (legacy) mode
  readonly credentials: Credentials;
  readonly itemIds: readonly string[];
  readonly cpf: string | null;      // 11 digits; null only in legacy mode
};
type Config = { readonly people: readonly Person[] };
```

- **When `PLUGGY_PEOPLE` is unset:** today's variables (`PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET`, `PLUGGY_ITEM_IDS`) produce one person with `name: null` and `cpf: null`, and every message stays identical to today's.
- **When `PLUGGY_PEOPLE` is set:** it holds a comma-separated list of names. Each name must match `^[a-z][a-z0-9]*$` and be unique. For each name, the four variables suffixed with the uppercased name are required.
  - The CPF is read with punctuation stripped and must have 11 digits. Check digits are not validated.
  - The unsuffixed legacy variables are then ignored. If any of them is also set, that is reported as a problem, so a half-migrated config is never silently ambiguous.
- **Problems are collected across all people,** as `loadConfig` does today. The same connection ID under two people is an error, and so is the same CPF under two people.

### 2. Routing connections to the right client

`createPluggyClient` is unchanged: one client per credential pair, each with its own token cache and rate limiter. Pluggy limits per API key, so per-client limiting is correct.

A **household bank** implements the existing `Bank` contract over several clients. That keeps `core/` and the tools unaware of how many clients exist.

- `getConnection`, `getAccounts`, `getConsent` and `getInvestments` take a `connectionId` and route through a `connectionId → client` map built from config.
- `getTransactions(account)` and `getBills(account)` route by `account.connectionId`.
- `getAccount(accountId)` routes through an `accountId → client` map, filled as accounts are fetched. On a miss, it tries each client in config order and treats `NotFoundError` as "next". It rejects with `NotFoundError` only when every client has said not found.
- `verifyCredentials` is per person: `init` and `doctor` call it on each person's client and report each person separately (next section). The household bank does not swallow that difference.

Where it lives: `src/pluggy/household.ts`, composed in `src/bin/main.ts`. In legacy mode the household holds one client, so there is a single code path.

### 3. Who owns what (`Source` and the tools)

`Source.connections` stays `readonly string[]`, so every existing `collectAccounts(bank, source.connections, …)` call site is unchanged. Ownership lives in a new `Source.household: Household` (`src/core/household.ts`): the members, each with a name, a CPF and their connection IDs. It is empty in legacy mode. The tools map a connection to its person through `ownerOf(household, connectionId)` when formatting results. (Revised 2026-12-05 during planning; the first draft changed `connections` to a list of objects.)

- **On outputs:** per-account and per-connection results gain `person` when it isn't `null`. That covers `getAccounts`, `getBalanceByAccount`, `getInvestments` positions, `getBills`, `listInstalmentPlans`, `listSources`, the `dataThrough` and `unavailable` entries, and transaction rows in `listTransactions` and `getTransactionDetails`. In legacy mode `person` is `null`, so `prune` strips it and the output is byte-identical to today's.
- **The `person` filter** is an optional string on every tool that spans connections: `getAccounts`, `getBalance`, `getTransactions`, `listTransactions`, `getInvestments`, `listInstalmentPlans` and `listSources`. `getBills` and `getBillSummary` take one `accountId`, which already names its owner, so they get no filter. Their household-transfer exclusion uses the household-wide scope.
  - An unknown name returns readable `isError` content that lists the configured names, the same way an unknown `connectionId` is reported today.
  - **In legacy mode the parameter does not exist.** Tool schemas are built at registration from the source, and `person` is added only when `PLUGGY_PEOPLE` is set. A legacy agent therefore sees today's schema, byte for byte.
  - The filter narrows the connection set before any fetch, so it composes with `connectionId` where a tool has both: both must agree, or the tool reports that the connection belongs to someone else.
- **Tool descriptions** follow the three-part template. In household mode only, they gain one line under "Use this tool when" for the per-person case, plus the `getTransactions` sentence about household transfers. Legacy descriptions are unchanged.
- **Each new parameter gets a test proving it reaches the request** (CLAUDE.md rule).

### 4. Capturing the payer's document

Today `Transaction.document` is `paymentData.receiver.documentNumber` on every row (`src/pluggy/transaction-mapper.ts`). The live recon found `payer` present on 382 of 436 rows with `paymentData` (`docs/research/2026-07-26-phase-0-5-recon.md`), but we never parse it. A transfer *into* one person's account from the other is recognizable only by its payer.

- `wire.ts`: add `payer` to `PAYMENT_DATA` with the same shape as `receiver` (`documentNumber.value`, `name`), all `nullish`.
- `Transaction` gains `payerDocument: string | null`, digits only via `toDigits`.
- Storage: a `payer_document TEXT` column on `cache.db` `transactions`, via a `user_version` migration. `cache.db` is droppable, so the migration can be a drop-and-rebuild, which is cheaper than an `ALTER`. That is the builder's call within existing migration conventions.
- `document` keeps its current meaning (the receiver). Counterparty categorization is untouched.

**This step depends on a probe (Phase 0 below).** We assume, without having verified it, that on an inflow the payer is the sender and the receiver is the account holder, and the reverse on an outflow. The rule in §5 uses the transaction's sign so that it doesn't depend on that assumption holding everywhere.

### 5. Household transfer detection (`src/core/household-transfer.ts`)

A pure function over a `DerivedTransaction` and a scope:

```ts
type Scope = { readonly cpfs: ReadonlySet<string> };   // household: all CPFs; person view: that person's CPF only
function isHouseholdTransfer(row: DerivedTransaction, scope: Scope): boolean
```

- **The counterparty:** on an outflow (`amountCents < 0`) it is `row.document` (the receiver). On an inflow it is `row.payerDocument`.
- **The rule:** a row is a household transfer when its counterparty is in `scope.cpfs`.
- **Household scope** uses every configured CPF. A transfer from Fe to Ana is excluded on both sides. So is one from Fe's bank A to her bank B, which overlaps with Pluggy's "same person" category, harmlessly.
- **Person scope** uses only that person's CPF. Ana's view counts the money she got from Fe as received, and Fe's view counts it as spent. A transfer between two of Ana's own banks is excluded in her view.
- **Legacy mode** has an empty set and detects nothing, so behavior is unchanged.

**Where it applies:** everywhere `isSelfTransfer` excludes a row from totals today, namely `aggregate.ts` (`spentCents`/`receivedCents`), `bill-rows.ts` and `bill-summary-format.ts`. The row still appears in its category group and in `listTransactions`, as self-transfers do today, marked with `householdTransfer: true`. A row is never dropped from a listing.

**Where the scope comes from:** the tool layer builds it from the `person` filter and config, then passes it into core. `core/` never reads config.

### 6. The retrieval tool: `getHouseholdTransfers`

```
Lists money moved between household members over a period.

Use this tool when:
- the user asks how much one person sent the other
- a household total looks low and the user wants to see what was left out as internal

Returns: for each direction (from → to), the total in cents and the count, plus the transfers themselves, newest first, capped.
```

- **Input:** `startDate`, `endDate` (same validation as `listTransactions`), and an optional `limit` (1–100, default 50) plus `cursor` for the rows.
- **Direction** is computed from both sides. An outflow from Fe's account to Ana's CPF is "fe → ana", and so is the matching inflow on Ana's account.
  - To avoid counting one transfer twice, **direction totals sum outflows only**. Inflows whose matching outflow is absent, because the sender's bank isn't connected, are still listed and are labeled by their payer.
  - Builder's call on presentation: the output must say which side each row was observed on.
- **Self-moves** (a counterparty equal to the person's own CPF) go in their own "within fe" bucket, so "how much did we send each other" isn't padded by moves between a person's own banks.
- **Registered only when `PLUGGY_PEOPLE` is set,** so a legacy user's tool list is unchanged. With `PLUGGY_PEOPLE` naming a single person, the tool is registered, and calling it returns readable `isError` content saying it needs at least two people.

### 9. Upstream readiness

An upstream PR is likely but not decided. The work is shaped so that path stays cheap:

- **Legacy mode is the upstream contract.** Every existing user keeps today's configuration, outputs, tools, schemas and descriptions (see Anti-goals). Household mode is purely additive and opt-in through `PLUGGY_PEOPLE`.
- **The payer document (§4) stands on its own.** Capturing `paymentData.payer` is useful without any household code, so it is built without depending on Tasks 1–3 and can be offered upstream as a separate, smaller PR first.
- **One task, one reviewable commit series.** The commits can be split into PRs along task lines without rewriting.
- **Nothing fork-specific in code or committed text.** No personal names, CPFs, IDs or amounts, and no references to this fork. Examples use the synthetic `fe`/`ana` and invalid-check-digit CPFs.
- **The maintainer's conventions:** no CHANGELOG entry (the maintainer writes it at release time), ADR amendments in the existing style, and the README written for any household rather than this one.
- **An issue first, optionally.** The new config surface (`PLUGGY_PEOPLE` and the suffixed variables) is the part most likely to draw API-shape feedback. If the user decides to go upstream, opening an issue that proposes that shape before the PR is the cheap way to learn the maintainer's preference.

### 7. `init` and `doctor`

Both report per person:

```
fe
  ✓ credentials accepted
  ✓ 1a2b…  MeuPluggy  UPDATED  synced 2h ago
ana
  ✗ credentials refused: …
```

- One person's refused credentials do not stop the other person's checks, and the exit code reflects any failure.
- In legacy mode the output is unchanged: no heading and no indentation.

### 8. Docs

- **README:** a "Household" section covering the variables, an MCP `env` block example with synthetic values, and what counts as a household transfer and what doesn't (no CPF means not detected).
- **ADR:** an amendment to §4 for the new variables and to §14 for the household-transfer rule.
- **CHANGELOG:** none. The maintainer writes it at release time.

## Phases

Each phase is TDD, ends with `typecheck → lint → deps → test → build` green, and stops for review and `/ship-phase cm`.

0. **Probe (no product code).** Against live data, check four things:
   - whether `payer` and `receiver` carry the sender and the holder in the assumed directions;
   - whether a known transfer between the two people shows the other's CPF on both sides;
   - how often `payer` is missing on PIX/TED inflows;
   - whether a second credential pair authenticates.
   Write an anonymized note to `docs/research/2026-12-xx-household-probe.md`. **If the payer field is unreliable, stop and revisit §4–§5 before Phase 4.**
1. **Config:** `PLUGGY_PEOPLE` parsing, legacy mode, and every problem message.
2. **Household bank and composition:** routing, `Source.connections` with owners, and `init`/`doctor` per person.
3. **Person on outputs and the `person` filter** across tools.
4. **Payer document:** wire, mapper, `Transaction`, the migration, and the store.
5. **Household transfer detection** in core, with exclusion from totals and the `householdTransfer` flag on rows.
6. **`getHouseholdTransfers`.**
7. **Docs:** README and ADR amendments.

## Left to the builder

- The exact module name and shape of the household bank, as long as it implements `Bank`.
- The migration mechanics for `payer_document` (drop-and-rebuild or `ALTER`), within the conventions in `src/storage/migrations.ts`.
- Cursor encoding for `getHouseholdTransfers`, reusing `src/mcp/cursor.ts` where it fits.
- The exact output shape of `getHouseholdTransfers` and `init`/`doctor`, within §6–§7.

## Decided during planning

- **Branch base:** `feat/household` from the fork's `main` after PR #1 (reserved balances) merged.
- **Implementation plan:** `docs/plans/2026-12-05-household-multi-person-plan.md`.
- **Deferred non-goals:** `docs/backlog/06-household-joint-accounts.md` and `docs/backlog/07-household-transfers-without-cpf.md`.

## Open, for the user

- **Upstream (likely, not decided, not a priority):** see §9 for how the work keeps that path open. this changes the public config surface. Whether to propose it upstream, and whether to open an issue first, is the user's call and does not block the fork.
