import type { Account, ReservedPot } from "./account.ts";

export type Summary = {
  readonly cashCents: number;
  readonly creditUsedCents: number;
  readonly investedCents?: number;
  readonly loanCents?: number;
  /** Savings pots inside bank accounts, outside `cashCents`. Present once any pot is listed. */
  readonly reservedCents?: number;
  readonly currency: string;
  readonly accountsCounted: number;
};

export type SummaryResult =
  | { readonly ok: true; readonly summary: Summary }
  | { readonly ok: false; readonly currencies: readonly string[] };

type Totals = {
  cashCents: number;
  creditUsedCents: number;
  investedCents: number;
  loanCents: number;
  reservedCents: number;
  hasInvestments: boolean;
  hasLoans: boolean;
  hasReserved: boolean;
};

function reportedPots(account: Account): readonly ReservedPot[] {
  if (account.reserved?.status === "reported") {
    return account.reserved.pots;
  }
  return [];
}

function currenciesIn(accounts: readonly Account[]): readonly string[] {
  const potCurrencies = accounts.flatMap(reportedPots).map((pot) => pot.currency);
  return [...new Set([...accounts.map((account) => account.currency), ...potCurrencies])].sort();
}

function sumBalances(accounts: readonly Account[]): Totals {
  const totals: Totals = {
    cashCents: 0,
    creditUsedCents: 0,
    investedCents: 0,
    loanCents: 0,
    reservedCents: 0,
    hasInvestments: false,
    hasLoans: false,
    hasReserved: false,
  };

  for (const account of accounts) {
    switch (account.type) {
      case "BANK":
        totals.cashCents += account.amountCents;
        addReserved(totals, account);
        break;
      case "CREDIT":
        totals.creditUsedCents += account.amountCents;
        break;
      case "INVESTMENT":
        totals.investedCents += account.amountCents;
        totals.hasInvestments = true;
        break;
      case "LOAN":
        totals.loanCents += account.amountCents;
        totals.hasLoans = true;
        break;
    }
  }

  return totals;
}

function addReserved(totals: Totals, account: Account): void {
  if (account.reserved?.status !== "reported") {
    return;
  }

  totals.hasReserved = true;
  for (const pot of account.reserved.pots) {
    totals.reservedCents += pot.amountCents;
  }
}

function createSummary(currency: string, accountsCounted: number, totals: Totals): Summary {
  let investedFields: Pick<Summary, "investedCents"> | Record<string, never>;
  if (totals.hasInvestments) {
    investedFields = { investedCents: totals.investedCents };
  } else {
    investedFields = {};
  }

  let loanFields: Pick<Summary, "loanCents"> | Record<string, never>;
  if (totals.hasLoans) {
    loanFields = { loanCents: totals.loanCents };
  } else {
    loanFields = {};
  }

  let reservedFields: Pick<Summary, "reservedCents"> | Record<string, never>;
  if (totals.hasReserved) {
    reservedFields = { reservedCents: totals.reservedCents };
  } else {
    reservedFields = {};
  }

  return {
    cashCents: totals.cashCents,
    creditUsedCents: totals.creditUsedCents,
    currency,
    accountsCounted,
    ...investedFields,
    ...loanFields,
    ...reservedFields,
  };
}

export function summarize(accounts: readonly Account[]): SummaryResult {
  const currencies = currenciesIn(accounts);

  if (currencies.length !== 1) {
    return { ok: false, currencies };
  }

  const currency = currencies[0];
  if (currency === undefined) {
    return { ok: false, currencies };
  }

  return { ok: true, summary: createSummary(currency, accounts.length, sumBalances(accounts)) };
}
