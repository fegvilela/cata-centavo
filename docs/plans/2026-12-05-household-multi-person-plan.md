# Household (multi-person) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. One task per phase: stop after each for review and `/ship-phase cm`. Commit only when the user asks.

**Goal:** One MCP server reads several people's Pluggy accounts and answers for the household by default, or for one `person` on request. Transfers between household members are excluded from household totals and can be retrieved through `getHouseholdTransfers`.

**Architecture:** Config grows a list of people, each with their own credentials, connection IDs and CPF. `src/pluggy/household.ts` implements the existing `Bank` contract over one Pluggy client per person, so `core/` and most tools are unchanged. Who owns a connection and whether a row is a household transfer are derived at read time from a `Household` value (`src/core/household.ts`) that the composition root builds from config. Neither is stored.

**Tech Stack:** Node 24 with type stripping, TypeScript, `node:test`, `node:sqlite`, Zod, `@modelcontextprotocol/sdk`.

**Spec:** `docs/plans/2026-12-05-household-multi-person-design.md`

## Global Constraints

- Run `nvm use` first. The gate is `npm run typecheck && npm run lint && npm run deps && npm test && npm run build`, in that order. All of it must be green at the end of every task.
- No new dependencies.
- No `enum` and no parameter properties. Use a `const` object plus a derived union.
- Source files import with `.ts` extensions.
- Nothing reaches stdout except JSON-RPC. `init` and `doctor` output goes to stderr.
- `src/core/` imports nothing from `pluggy/`, `storage/` or `mcp/`. `npm run deps` enforces this.
- Money is integer cents in code and a decimal string at the boundary (`toDecimal`).
- Absence is `null`, never `''`. Serialization strips only `null` and `undefined` (`prune`).
- **Legacy-mode UX must not change.** With no `PLUGGY_PEOPLE`, every existing test passes unmodified, and these are all byte-identical to `main`: tool outputs, `init`/`doctor` output, the registered tool list, every tool's input schema and every tool description. Household additions (the `person` parameter, extra description lines, `getHouseholdTransfers`) exist only when `PLUGGY_PEOPLE` is set.
- **Keep the upstream path open** (design §9):
  - nothing fork-specific in code or committed text;
  - Task 4 (payer document) imports nothing from Tasks 1–3, so it can ship upstream alone;
  - each task's commits can become their own PR without rewriting.
- The repo is public. Use synthetic CPFs only: `11111111111` and `22222222222`, which have invalid check digits and so can never be a real person. Use synthetic names only: `fe` and `ana`.
- Variable names, exactly: `PLUGGY_PEOPLE`, `PLUGGY_CLIENT_ID_<NAME>`, `PLUGGY_CLIENT_SECRET_<NAME>`, `PLUGGY_ITEM_IDS_<NAME>` and `PLUGGY_CPF_<NAME>`, where `<NAME>` is the person's name uppercased. Names match `^[a-z][a-z0-9]*$`.
- Tool descriptions use the three-part template (what it does / "Use this tool when:" / "Returns:").
- Every new tool parameter has a test proving it reaches the request.
- Prefer `if` over the ternary. Use docblocks, not inline comments. Prefer table tests.
- All committed text is in English.

## Review Focus

1. **A person filter that silently returns everything.** `person: "ana"` must narrow every fetch. A typo such as `"Ana"` or `"anna"` must produce readable `isError` content that names the configured people, never household totals. Owner: Task 3.
2. **An inflow mistaken for a household transfer.** On an inflow, `document` is the *receiver*, which may be the account holder's own CPF, so salary paid into Ana's account must not be excluded. Detection must read `payerDocument` on inflows. Owner: Task 5, test `salary inflow whose receiver is the holder is not a household transfer`.
3. **One person's credentials failing.** If Ana's secret is rotated, `getBalance` must report Ana's connections as unavailable, exactly as an unreachable connection is reported today. It must not crash, and it must not drop her silently to show Fe-only totals as the household. Owner: Task 2, `household bank surfaces one client's AuthError per connection`.
4. **A transfer counted twice in `getHouseholdTransfers`.** When both sides are connected, the direction total includes the outflow only. An inflow appears in the totals only when its outflow is not visible. Owner: Task 6.
5. **A legacy user upgrading.** Today's three variables, plus a stray `PLUGGY_CPF`, must still load, and outputs must have no `person` keys. Owner: Task 1 (config) and Task 3 (outputs).

## Design corrections (applied to the design doc on approval)

- §3: `Source.connections` stays `readonly string[]`. Ownership lives in a new `Source.household: Household`. This keeps every existing `collectAccounts(bank, source.connections, …)` call site unchanged.
- §3: `getBillSummary` gets no `person` filter, because it is addressed by `accountId`. Bill exclusion uses the household-wide scope.
- §3 and §6: in legacy mode the `person` parameter, the extra description lines and `getHouseholdTransfers` are not registered at all, so the legacy UX is unchanged down to tool schemas.
- §9 (new): upstream readiness.

## File map

| File | Change |
|---|---|
| `src/config.ts` | `Person`, `Config.people`, `PLUGGY_PEOPLE` parsing |
| `src/core/household.ts` (new) | `Household` type, `ownerOf`, `connectionsFor`, `transferScope`, `LEGACY` handling |
| `src/core/household-transfer.ts` (new) | `isHouseholdTransfer`, `counterpartyOf` |
| `src/pluggy/household.ts` (new) | `createHouseholdBank` |
| `src/mcp/source.ts` | `household` on the ready source |
| `src/mcp/tools/person.ts` (new) | `personInput`, `resolvePerson` (shared filter validation) |
| `src/mcp/tools/household-transfers.ts` (new) | `getHouseholdTransfers` |
| `src/bin/main.ts` | composition |
| `src/cli/init.ts`, `src/cli/doctor.ts` | per-person checks and output |
| `src/pluggy/wire.ts`, `src/pluggy/transaction-mapper.ts` | `payer` |
| `src/core/transaction.ts` | `payerDocument` |
| `src/storage/migrations.ts`, `src/storage/transactions.ts`, `src/storage/transaction-row.ts` | `payer_document` |
| `src/core/aggregate.ts`, `src/core/bill-rows.ts`, `src/mcp/tools/bill-summary-format.ts` | exclusion by scope |
| `src/mcp/tools/{accounts,balance,transactions,list-transactions,transaction-details,investments,instalment-plans,sources,bills}.ts` | `person` on outputs, plus the filter where listed |
| `tests/fakes/fake-source.ts`, `tests/fakes/transaction-builder.ts` | `household` and `payerDocument` defaults |

---

### Task 0: Live-data probe (no product code)

**Files:**
- Create: `docs/research/2026-12-05-household-probe.md`
- Scratch, not committed: `<scratchpad>/household-probe.ts`

**Interfaces:**
- Consumes: `createPluggyClient` (`src/pluggy/client.ts`) and `loadConfig` from today's code. It runs once per credential pair from `.env.local`.
- Produces: a go/no-go answer for Tasks 4–6.

- [ ] **Step 1:** You add the second person's credentials, connection IDs and both CPFs to `.env.local` under the Task 1 variable names. I never print them.
- [ ] **Step 2:** Write the scratch script. For each person, it authenticates and walks transactions on every BANK account for the last 90 days. For rows with `paymentData`, it tallies:
  - `payer` present or absent, split by sign;
  - whether `payer.documentNumber` equals the holder's CPF on outflows;
  - whether `receiver.documentNumber` equals the holder's CPF on inflows;
  - rows whose counterparty CPF, picked by the sign rule, is the *other* person's CPF.

  It prints only counts and booleans, never names, CPFs, IDs or amounts.
- [ ] **Step 3:** Run it with `node <scratchpad>/household-probe.ts`. Expected: both pairs authenticate, and the counts print.
- [ ] **Step 4:** Write the anonymized findings to the research note, in the format of `docs/research/2026-12-05-reserved-balances-probe.md`.
  - **Go** if, on inflows, the payer is the sender in ≥ 90% of PIX/TED rows, and if at least one known transfer between the two people is visible from both sides.
  - Otherwise **stop** and bring the numbers back before Task 4.

### Task 1: Config — people

**Files:**
- Modify: `src/config.ts`
- Test: `tests/config.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type Person = {
    readonly name: string | null;          // null only in legacy mode
    readonly credentials: Credentials;
    readonly itemIds: readonly string[];
    readonly cpf: string | null;           // 11 digits; null only in legacy mode
  };
  export type Config = { readonly people: readonly Person[] };
  ```
  `loadConfig(env): ConfigResult` keeps its signature.

- [ ] **Step 1: Update the existing first test** to expect `{ people: [{ name: null, credentials: {...}, itemIds: [ID_A, ID_B], cpf: null }] }`. This shape change is deliberate and is the only edit to an existing assertion. Add these table cases in a new `describe("loadConfig with PLUGGY_PEOPLE")`:
  - `reads two people`. Input: `PLUGGY_PEOPLE: "fe,ana"` plus the four suffixed variables each, with `PLUGGY_CPF_FE: "111.111.111-11"`. Expect two `Person`s in config order, with `cpf: "11111111111"`.
  - `reports every missing per-person variable`. Input: `PLUGGY_PEOPLE: "fe,ana"` with only Fe's variables set. Expect four problems naming `PLUGGY_CLIENT_ID_ANA`, `PLUGGY_CLIENT_SECRET_ANA`, `PLUGGY_ITEM_IDS_ANA` and `PLUGGY_CPF_ANA`.
  - `rejects a name that is not lowercase alphanumeric`. Inputs `"Fe"`, `"f-e"` and `"1fe"`. Expect a problem naming `PLUGGY_PEOPLE` and the bad name.
  - `rejects a repeated name`, `rejects the same connection id under two people` and `rejects the same CPF under two people`.
  - `rejects a CPF that is not 11 digits`. Input `"123"`.
  - `rejects legacy variables alongside PLUGGY_PEOPLE`. Set `PLUGGY_CLIENT_ID` too. Expect a problem saying the unsuffixed variables are ignored when `PLUGGY_PEOPLE` is set and should be removed.
  - `ignores a stray PLUGGY_CPF in legacy mode`. Expect the result to be OK, with `cpf: null`.
- [ ] **Step 2:** Run `node --test tests/config.test.ts`. Expected: FAIL on the shape and the new cases.
- [ ] **Step 3: Implement.** `loadConfig` branches on `PLUGGY_PEOPLE`. Legacy mode reuses `readRequired` and `readItemIds` unchanged, and wraps the result as one `Person`. The people branch calls `readRequired`, `readItemIds` and a new `readCpf(env, name, problems): string | null` for each suffixed name.
  - Every problem is collected before returning.
  - `readItemIds` takes the variable name as a parameter. Its messages stay as they are for `PLUGGY_ITEM_IDS`.
  - Move the existing `idProblems` duplicate check so it also runs over the concatenated IDs of all people.
- [ ] **Step 4:** Update the three consumers so the typecheck passes in legacy mode only, with no behavior change. `src/cli/init.ts:56` and `src/cli/doctor.ts:54` use `config.people[0]` for now. `src/bin/main.ts` uses `people.flatMap(p => p.itemIds)` and `people[0].credentials`. Task 2 replaces all three.
- [ ] **Step 5:** Run the full gate. Expected: green, with every pre-existing test passing.

### Task 2: Household value, household bank, composition, `init` and `doctor`

**Files:**
- Create: `src/core/household.ts`, `src/pluggy/household.ts`
- Modify: `src/mcp/source.ts`, `src/bin/main.ts`, `src/cli/init.ts`, `src/cli/doctor.ts`, `tests/fakes/fake-source.ts`
- Test (new): `tests/core/household.test.ts`, `tests/pluggy/household.test.ts`
- Test (extend): `tests/cli/init.test.ts`, `tests/cli/doctor.test.ts`

**Interfaces:**
- Consumes: `Person` and `Config` (Task 1), the `Bank` contract (`src/core/contracts.ts:108`) and `NotFoundError` (`src/pluggy/errors.ts`).
- Produces:
  ```ts
  // src/core/household.ts — pure, no imports outside core
  export type Member = { readonly name: string; readonly cpf: string; readonly connectionIds: readonly string[] };
  export type Household = { readonly members: readonly Member[] };   // empty in legacy mode
  export const SOLO: Household;                                       // { members: [] }
  export function ownerOf(household: Household, connectionId: string): string | null;
  export function connectionsFor(household: Household, person: string): readonly string[] | null; // null = unknown name
  export function memberNames(household: Household): readonly string[];

  // src/pluggy/household.ts
  export function createHouseholdBank(clients: readonly { readonly connectionIds: readonly string[]; readonly bank: Bank }[]): Bank;

  // src/mcp/source.ts — ready branch gains:
  readonly household: Household;
  ```
  `init` and `doctor` reports gain a per-person grouping:
  `InitReport` "checked" → `{ kind: "checked"; storage; people: readonly { name: string | null; credentials: "ok" | { reason: string }; outcomes: readonly ConnectionOutcome[] }[] }`.
  `DoctorReport` "checked" gets the same treatment, with `diagnoses`. The top-level `"credentials"` kind remains only for legacy mode.

- [ ] **Step 1: Failing tests for `src/core/household.ts`** (table tests): `ownerOf` returns the member's name for that member's connection, and `null` for an unknown connection and in `SOLO`. `connectionsFor` returns `null` for an unknown name and the member's IDs for a known one. `memberNames` keeps config order.
- [ ] **Step 2: Failing tests for `createHouseholdBank`.** Build it over two `fakeBank`s, Fe's with `conn-fe` and Ana's with `conn-ana`.
  - `routes connection-scoped calls to the owning client`: `getAccounts`, `getConnection`, `getConsent` and `getInvestments` for `conn-ana` reach only Ana's fake, which you can see in each fake's `calls`.
  - `routes account-scoped calls by account.connectionId`: `getTransactions` and `getBills`.
  - `getAccount tries each client until one knows the id`: the ID exists only in Ana's fake, and the result comes back.
  - `getAccount rejects NotFoundError when no client knows the id`.
  - `getAccount propagates a non-NotFound failure immediately`.
  - `rejects a connection id no client owns with NotFoundError`.
  - `household bank surfaces one client's AuthError per connection`: Ana's fake has `credentialsRejected`, and `getAccounts("conn-ana")` rejects with `AuthError` while `conn-fe` still resolves.
  - `verifyCredentials verifies every client`.
- [ ] **Step 3:** Run both new test files. Expected: FAIL, because the modules don't exist.
- [ ] **Step 4: Implement both modules.** The household bank builds a `Map<connectionId, Bank>` once. `getAccount` walks the clients in order and catches only `NotFoundError`.
- [ ] **Step 5: Composition.** In `src/bin/main.ts`, `createReadySource` and `toSource` build one `createPluggyClient` per person, then `createHouseholdBank` and a `Household`.
  - In legacy mode the household is `SOLO` and the bank is the single client.
  - `connections` is all IDs in config order.
  - Pass the household into the `Source`.
  - `fakeSource` gains an optional `household`, defaulting to `SOLO`.
- [ ] **Step 6: Failing tests for `init` and `doctor`.** Add these cases:
  - `checks each person separately and keeps going when one is refused`: Ana's credentials are rejected. The report has Fe's outcomes, Ana with `{ reason }`, and exit code 1.
  - `formats people as headed groups`: the lines match design §7, with the name on its own line and entries indented two spaces.
  - `legacy output is unchanged`: the existing format tests are not edited.
- [ ] **Step 7: Implement.** `createBank` stays as it is (`(credentials) => Bank`). The per-person loop lives in `runInit` and `runDoctor`.
- [ ] **Step 8:** Run the full gate, then `npm run mutation`, and read the survivors in `src/core/household.ts` and `src/pluggy/household.ts`.

### Task 3: `person` on outputs and as a filter

**Files:**
- Create: `src/mcp/tools/person.ts`, `tests/mcp/tools/person.test.ts`
- Modify:
  - with output only: `accounts.ts`, `bills.ts`, `transaction-details.ts`;
  - with output and filter: `balance.ts`, `transactions.ts`, `list-transactions.ts`, `investments.ts`, `instalment-plans.ts`, `sources.ts`;
  - `src/mcp/tools/transaction-input.ts`.
- Test: the matching `tests/mcp/tools/*.test.ts`

**Interfaces:**
- Consumes: `Household`, `ownerOf`, `connectionsFor` and `memberNames` (Task 2).
- Produces:
  ```ts
  // src/mcp/tools/person.ts
  export const personInput: z.ZodOptional<z.ZodString>;   // z.string().min(1).optional()
  export type PersonScope =
    | { readonly ok: true; readonly person: string | null; readonly connections: readonly string[] }
    | { readonly ok: false; readonly message: string };
  export function resolvePerson(source: ReadySource, person: string | undefined): PersonScope;
  ```
  - Unknown name: `Unknown person: <name>. Configured people: fe, ana.`
  ```ts
  export function withPerson<T extends z.ZodRawShape>(schema: z.ZodObject<T>, household: Household): z.ZodObject<T> | z.ZodObject<T & { person: typeof personInput }>;
  export function withPersonLine(description: string, household: Household): string;  // inserts the line at the end of the "Use this tool when" list
  export const PERSON_USE_LINE = "- The user asks about one person's money rather than the household's, by passing `person`.";
  ```
  - `household.members.length === 0` (legacy) returns the schema and the description unchanged, as the same object and string.
  - Each filtered tool's `register*` builds its schema and description with these from `deps.source`. A source that isn't ready counts as legacy.

- [ ] **Step 1: Failing table tests.**
  - `resolvePerson`: undefined gives all connections, a known name gives that person's connections, and an unknown name gives the exact message.
  - `withPerson and withPersonLine return their input untouched in legacy mode`, asserted with `assert.equal` on identity.
  - `withPersonLine puts the line last under "Use this tool when"`.
  - In `tests/mcp/server.test.ts`: `legacy tool list, schemas and descriptions match main`. Register against a `SOLO` source and snapshot every tool's name, JSON input schema and description against values captured from `main` before this task. Capture them with a one-off script, and write them into the test as literals.
- [ ] **Step 2: Failing tool tests, one per filtered tool.** Each is named `<tool> person filter reaches the request`. Use a two-person `fakeSource` and assert that the fake bank's `calls` contain only Ana's connection IDs, plus the tool's existing result shape.
  - Also add `<tool> rejects an unknown person as readable content`, asserting `isError: true` and the exact message.
  - For `getInvestments` and `listInstalmentPlans`, add `person and connectionId must agree`. Ana's name with Fe's connection gives `isError` saying `Connection <id> belongs to fe, not ana.`
- [ ] **Step 3: Failing output tests.**
  - `getAccounts tags each account with its owner`: `person: "ana"` on Ana's accounts.
  - `legacy output has no person key`: in a `SOLO` source, `JSON.parse(text)` has no `person` key anywhere. Use a recursive key search helper in the test.
  - Do the same for `listSources`, `getBalanceByAccount`, `listTransactions` rows, `getTransactionDetails` and `getInvestments` positions.
- [ ] **Step 4: Implement.**
  - Each filtered tool registers `withPerson(schema, household)` and `withPersonLine(DESCRIPTION, household)`. The handlers' own `safeParse` uses the same built schema, created once per registration.
  - Call `resolvePerson` right after the `source.ok` check, and pass `scope.connections` wherever `deps.source.connections` is passed today.
  - Format the owner as `person: ownerOf(source.household, x.connectionId)`. `prune` drops it in legacy mode.
- [ ] **Step 5:** Run the full gate.

### Task 4: Payer document

**Files:**
- Modify: `src/pluggy/wire.ts`, `src/pluggy/transaction-mapper.ts`, `src/core/transaction.ts`, `src/storage/migrations.ts`, `src/storage/transactions.ts`, `src/storage/transaction-row.ts`, `tests/fakes/transaction-builder.ts`, `tests/fixtures/transactions-page.json`
- Test: `tests/pluggy/wire.test.ts`, `tests/pluggy/mapper.test.ts`, `tests/storage/transactions.test.ts`, `tests/storage/migrations.test.ts`

**Interfaces:**
- Produces: `Transaction.payerDocument: string | null`, digits only, documented as the payer's CPF/CNPJ (absent on cards). The `tx()` builder defaults it to `null`.

- [ ] **Step 1: Failing tests.**
  - wire: `parses paymentData.payer like receiver`, and `payer omitted or null both parse`.
  - mapper: `payerDocument is the payer's digits` (from `"222.222.222-22"` to `"22222222222"`), `payerDocument is null without payer`, and `document still reads receiver`.
  - storage: `round-trips payerDocument`.
  - migrations: `cache migration 4 adds payer_document`, asserting the column exists after `apply`.
- [ ] **Step 2:** Run the four files. Expected: FAIL.
- [ ] **Step 3: Implement.** In `PAYMENT_DATA`, add a `payer` with the same shape as `receiver`. Extract the shared object schema as `PARTY`.
  - Add `payerDocument` to the mapper's `paymentDetails` via `toDigits`.
  - Add cache migration `{ to: 4, up: "ALTER TABLE transactions ADD COLUMN payer_document TEXT;" }`.
  - Add `"payer_document"` to `TRANSACTION_COLUMNS`, the upsert `SET`, `transactionValues` and `rowToTransaction`, keeping the column order in step.
  - Add a synthetic `payer` to one fixture row in `transactions-page.json`.
- [ ] **Step 4:** Run the full gate, then `npm run mutation`.

### Task 5: Household transfer detection

**Files:**
- Create: `src/core/household-transfer.ts`, `tests/core/household-transfer.test.ts`
- Modify: `src/core/household.ts` (add `transferScope`), `src/core/aggregate.ts`, `src/core/bill-rows.ts`, `src/mcp/tools/bill-summary-format.ts`, `src/mcp/tools/transactions.ts`, `src/mcp/tools/list-transactions.ts`
- Test: `tests/core/aggregate.test.ts`, `tests/core/bill-rows.test.ts`, `tests/mcp/tools/transactions.test.ts`

**Interfaces:**
- Consumes: `Transaction.payerDocument` (Task 4), and `Household` and `resolvePerson` (Tasks 2–3).
- Produces:
  ```ts
  // src/core/household-transfer.ts
  export type TransferScope = { readonly cpfs: ReadonlySet<string> };
  export const NO_TRANSFERS: TransferScope;                         // empty set
  export function counterpartyOf(row: Transaction): string | null;  // outflow → document, inflow → payerDocument, zero → null
  export function isHouseholdTransfer(row: Transaction, scope: TransferScope): boolean;

  // src/core/household.ts
  export function transferScope(household: Household, person: string | null): TransferScope; // null → all CPFs

  // src/core/aggregate.ts
  export function aggregate(rows: readonly DerivedTransaction[], today: string, scope?: TransferScope): Aggregate;
  // Aggregate gains:
  readonly householdTransfers: { readonly count: number; readonly outCents: number; readonly inCents: number };

  // src/core/bill-rows.ts
  export function derivePostedCents(rows: readonly DerivedTransaction[], scope?: TransferScope): number;
  ```
  The default `scope` is `NO_TRANSFERS`, so legacy call sites are untouched.

- [ ] **Step 1: Failing table test** for `isHouseholdTransfer`, with household scope `{11111111111, 22222222222}`:
  - outflow, document `222…` → true;
  - inflow, payer `111…` → true;
  - `salary inflow whose receiver is the holder is not a household transfer`: an inflow with document `222…` (the holder, Ana) and payer `<a CNPJ>` → false;
  - inflow with `payerDocument: null` → false;
  - zero amount → false;
  - `NO_TRANSFERS` scope → always false;
  - person scope `{222…}` (Ana's view) with an inflow paid by `111…` → false, so it counts as income.
- [ ] **Step 2: Failing aggregate tests.**
  - `household transfers are excluded from spent and received but reported`: an outflow of −5000 to Ana's CPF and an inflow of +5000 paid by Fe. Expect `spentCents` and `receivedCents` without them, and `householdTransfers` of `{ count: 2, outCents: 5000, inCents: 5000 }`.
  - `rows stay in their category group`.
  - `without a scope nothing is excluded`.
  - `self-transfer exclusion wins when both apply`, so a row is not counted under `householdTransfers` twice. The self-transfer check runs first.
  - In `bill-rows`, add `derivePostedCents skips household transfers`.
- [ ] **Step 3: Failing tool tests.**
  - `getTransactions excludes a transfer between members from household totals`.
  - `getTransactions with person counts the other member's transfer as income`.
  - `getTransactions reports householdTransfers when any were excluded`: the output gains `householdTransfers: { count, sent, received }` as decimal strings, omitted when the count is 0.
  - `listTransactions marks household transfer rows`: `householdTransfer: true` on those rows, and absent on other rows. Use `null`, which prune strips, never `false`.
- [ ] **Step 4: Implement.** The tools build the scope with `transferScope(source.household, scope.person)` and pass it to `aggregate` and `derivePostedCents`.
  - `bill-summary-format.ts` `topTransactions` also skips `isHouseholdTransfer(row, transferScope(household, null))`.
  - **In household mode only,** append one sentence to the `getTransactions` description's Returns paragraph: transfers between household members are excluded from `spent` and `received` and counted in `householdTransfers`, and a single-person view counts them normally. The legacy description stays unchanged, which the Task 3 snapshot test enforces.
- [ ] **Step 5:** Run the full gate, then `npm run mutation`.

### Task 6: `getHouseholdTransfers`

**Files:**
- Create: `src/mcp/tools/household-transfers.ts`, `tests/mcp/tools/household-transfers.test.ts`
- Modify: `src/mcp/server.ts` (`REGISTRARS`), `tests/mcp/server.test.ts` (the tool inventory)

**Interfaces:**
- Consumes: `isHouseholdTransfer`, `counterpartyOf`, `transferScope`, `ownerOf` and `memberNames`; `reader.load` / `reader.query`; `encodeCursor` and `decodeCursor` (`src/mcp/cursor.ts`); and `dateInput` and `validateRange` (`transaction-input.ts`).
- Produces: the tool `getHouseholdTransfers` with input `{ startDate, endDate, limit?: 1–100 (default 50), cursor? }` and this output:
  ```
  { from, to, currency,
    directions: [{ from: "fe", to: "ana", total: "50.00", count: 1 }, …],   // between distinct members, outflows only (+ unmatched inflows)
    within:     [{ person: "fe", total: "20.00", count: 1 }, …],            // counterparty is the person's own CPF
    transfers:  [{ id, date, from, to, amount, observedOn: "fe" | "ana", description }],  // newest first
    nextCursor? }
  ```

- [ ] **Step 1: Failing tests.**
  - `one transfer seen from both sides counts once in directions`: Fe's outflow to Ana's CPF and Ana's matching inflow paid by Fe give `directions` of `[{ from: "fe", to: "ana", total: "50.00", count: 1 }]` and two `transfers` rows with different `observedOn`.
  - `an inflow whose sender is not connected still counts`: only Ana's inflow is present, so the direction is counted from that inflow.
  - `moves between one person's banks go to within`.
  - `rows are capped and paginate`: 3 rows with `limit: 2` give 2 rows and a `nextCursor`, and the second call gives 1 row.
  - `startDate, endDate and limit reach the query`: assert through the rows returned for a narrowed range.
  - `one person in PLUGGY_PEOPLE is readable isError`: the message is `getHouseholdTransfers needs at least two people in PLUGGY_PEOPLE.`
  - In `tests/mcp/server.test.ts`: `getHouseholdTransfers is registered only with PLUGGY_PEOPLE`. A `SOLO` source keeps the legacy snapshot from Task 3, and a household source adds the tool.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement.** Load every household connection, then query the range over all accounts and keep the rows where `isHouseholdTransfer(row, transferScope(h, null))`.
  - `from` is the owner on outflows and the payer's member on inflows. `to` is the reverse.
  - **Matching for "counts once":** an inflow is dropped from the `directions` totals when an outflow exists with the same absolute `amountCents`, the reverse members, and a `localDate` within ±3 days, each outflow matching at most one inflow. This is the only heuristic, and it affects the totals only, never which rows are listed.
  - The description uses the three-part template from design §6.
- [ ] **Step 4:** Run the full gate.

### Task 7: Docs

**Files:**
- Modify: `README.md`, `docs/adr/0001-stack-and-architecture.md`
- Create: `docs/research/2026-12-xx-household-acceptance.md`

- [ ] **Step 1: README "Household" section.** It covers the variables, an MCP `env` block with synthetic values, the `person` filter, what counts as a household transfer (a CPF match on PIX/TED/boleto) and what doesn't (cash, cards, missing payer), and `getHouseholdTransfers`. Run the prose through the `humanizer` skill.
- [ ] **Step 2: ADR amendments.** Date them and put them under §4 (config: `PLUGGY_PEOPLE`, legacy precedence) and §14 (the household transfer rule, sign-based counterparty, scope per view). Match the style of the existing "Amendment, YYYY-MM-DD" blocks.
- [ ] **Step 3: Live acceptance.** Run against your real config: `doctor` shows both people, and `getBalance` with no filter equals Fe's plus Ana's. A known transfer between you is excluded from household `getTransactions`, counted in one person's view, and listed in `getHouseholdTransfers` in the right direction. Record the result anonymized in the acceptance note.
- [ ] **Step 4: User-scope MCP entry.** Outside this repo, the user-scope MCP server in `~/.claude-personal/.claude.json` runs `dist/bin/cata-centavo.js` with its own `env` block, separate from `.env.local`.
  - Rebuild `dist/` with `npm run build`.
  - Rewrite that entry's `env` with the `PLUGGY_PEOPLE` variables, using `jq` over the existing entry and `claude mcp add-json --scope user`. No secret is ever printed or echoed.
  - Restart the MCP servers. `listSources` from a session outside this repo should list both people.
- [ ] **Step 5: Secret rotation (end of project, done by the user).** You rotate both Pluggy client secrets. I then update them in both places, `.env.local` and the user-scope entry, by the same `jq` path, then run `doctor` to confirm both people still authenticate.
- [ ] **Step 6: Upstream prep (only if the user decides to go upstream).** Draft the PR description, or the API-shape issue first, from design §9, and run it through `humanizer`. Optionally split Task 4 into its own PR. Nothing is sent without explicit approval.
- [ ] **Step 7:** Run the full gate. No CHANGELOG entry: the maintainer writes it at release time.

## Verification (whole branch)

- After every task, run `nvm use && npm run typecheck && npm run lint && npm run deps && npm test && npm run build`. All of it must be green.
- Run `npm run mutation` after Tasks 2, 4 and 5, and read the survivors in the new modules.
- Legacy regression:
  - no pre-existing test assertion changes, except the one `loadConfig` shape test in Task 1;
  - the Task 3 snapshot of tool names, schemas and descriptions stays green through Task 7;
  - a final manual check runs `init`, `doctor` and every tool with only the three legacy variables set, and diffs the output against `main`.
- End to end: Task 7, Step 3.
