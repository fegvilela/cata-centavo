import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { account, connection, threeConnections } from "../../fakes/fake-bank.ts";
import { fakeLogger } from "../../fakes/fake-logger.ts";
import { fakeSource } from "../../fakes/fake-source.ts";
import type { Source } from "../../../src/mcp/source.ts";
import { handleGetBalance, registerGetBalance } from "../../../src/mcp/tools/balance.ts";

function message(result: { readonly content: readonly { readonly type: string; readonly text?: string }[] }): string {
  const first = result.content[0];
  assert.ok(first !== undefined);
  assert.equal(first.type, "text");
  assert.ok(first.text !== undefined);

  return first.text;
}

function payload(result: { readonly content: readonly { readonly type: string; readonly text?: string }[] }): Record<string, unknown> {
  return JSON.parse(message(result)) as Record<string, unknown>;
}

function deps(source: Source, log: ReturnType<typeof fakeLogger>) {
  let reader = null;
  let writer = null;
  if (source.ok) {
    reader = source.reader;
    writer = source.writer;
  }
  return { source, log, reader, writer, clock: { now: () => new Date() } };
}


describe("getBalance", () => {
  const log = fakeLogger();

  const refusals = [
    {
      why: "a connection failed",
      source: () => fakeSource({ unreachable: { "conn-2": new Error("Nubank is unavailable") } }),
      expect: /conn-2/,
    },
    {
      why: "a connection returned no accounts",
      source: () => {
        const fixture = threeConnections();
        return fakeSource({ accounts: { ...fixture.accounts, "conn-2": [] } });
      },
      expect: /no-accounts|returned no accounts/i,
    },
    {
      why: "two currencies are present",
      source: () => {
        const fixture = threeConnections();
        return fakeSource({
          accounts: {
            ...fixture.accounts,
            "conn-2": [account("acc-usd", { connectionId: "conn-2", currency: "USD" })],
          },
        });
      },
      expect: /BRL.*USD/,
    },
  ];

  for (const refusal of refusals) {
    it(`refuses when ${refusal.why}`, async () => {
      const result = await handleGetBalance(deps(refusal.source(), log));

      assert.equal(result.isError, true);
      assert.match(message(result), refusal.expect);
      assert.ok(!("cash" in result));
      assert.doesNotMatch(message(result), /cash|creditUsed|invested|loans/i);
    });
  }

  it("reports cash and credit utilization as separate figures", async () => {
    const source = fakeSource({
      connections: [connection("conn-1")],
      accounts: {
        "conn-1": [
          account("bank", { amountCents: 200_000 }),
          account("card", { type: "CREDIT", amountCents: 80_000 }),
        ],
      },
    });

    const result = await handleGetBalance(deps(source, log));

    assert.equal(result.isError, undefined);
    assert.deepEqual(payload(result), {
      cash: "2000.00",
      creditUsed: "800.00",
      currency: "BRL",
      accountsCounted: 2,
      asOf: [{ connectionId: "conn-1", lastUpdatedAt: "2026-07-25T09:00:00.000Z" }],
    });
    const resultPayload = payload(result);
    assert.ok(!("total" in resultPayload));
    assert.ok(!("invested" in resultPayload));
    assert.ok(!("loans" in resultPayload));
  });

  it("labels the card total creditUsed, not owed", async () => {
    const source = fakeSource({
      connections: [connection("conn-1")],
      accounts: {
        "conn-1": [
          account("bank", { amountCents: 573 }),
          account("card", { type: "CREDIT", amountCents: 9852 }),
        ],
      },
    });

    const result = await handleGetBalance(deps(source, log));
    const summary = payload(result);

    assert.equal(summary.creditUsed, "98.52");
    assert.equal("owed" in summary, false);
  });

  it("counts an account holding exactly zero", async () => {
    const source = fakeSource({
      connections: [connection("conn-1")],
      accounts: {
        "conn-1": [account("empty", { amountCents: 0 }), account("funded", { amountCents: 30_000 })],
      },
    });

    const result = await handleGetBalance(deps(source, log));
    const resultPayload = payload(result);

    assert.equal(resultPayload.cash, "300.00");
    assert.equal(resultPayload.accountsCounted, 2);
  });

  it("omits invested when no investment account exists", async () => {
    const source = fakeSource({
      connections: [connection("conn-1")],
      accounts: { "conn-1": [account("bank", { amountCents: 30_000 })] },
    });

    const result = await handleGetBalance(deps(source, log));
    const resultPayload = payload(result);

    assert.ok(!("invested" in resultPayload));
    assert.ok(!("loans" in resultPayload));
  });

  it("reports reserved pots as their own figure, never inside cash", async () => {
    const source = fakeSource({
      connections: [connection("conn-1")],
      accounts: {
        "conn-1": [
          account("bank", {
            amountCents: 80_000,
            reserved: {
              status: "reported",
              pots: [
                { id: "pot-1", name: "Travel", amountCents: 125_050, currency: "BRL", remuneration: null },
                { id: "pot-2", name: null, amountCents: 0, currency: "BRL", remuneration: null },
              ],
            },
          }),
          account("withheld", { amountCents: 5_000, reserved: { status: "unreported" } }),
        ],
      },
    });

    const result = await handleGetBalance(deps(source, log));

    assert.deepEqual(payload(result), {
      cash: "850.00",
      creditUsed: "0.00",
      reserved: "1250.50",
      currency: "BRL",
      accountsCounted: 2,
      asOf: [{ connectionId: "conn-1", lastUpdatedAt: "2026-07-25T09:00:00.000Z" }],
    });
  });

  it("still answers when a pot is held in another currency", async () => {
    const source = fakeSource({
      connections: [connection("conn-1")],
      accounts: {
        "conn-1": [
          account("bank", {
            amountCents: 10_000,
            reserved: {
              status: "reported",
              pots: [
                { id: "pot-1", name: null, amountCents: 7_000, currency: "BRL", remuneration: null },
                { id: "pot-1", name: null, amountCents: 2_500, currency: "USD", remuneration: null },
              ],
            },
          }),
        ],
      },
    });

    const result = await handleGetBalance(deps(source, log));

    assert.equal(result.isError, undefined);
    assert.equal(payload(result).reserved, "70.00");
  });

  it("omits reserved when no account lists a pot", async () => {
    const source = fakeSource({
      connections: [connection("conn-1")],
      accounts: { "conn-1": [account("withheld", { amountCents: 5_000, reserved: { status: "unreported" } })] },
    });

    const result = await handleGetBalance(deps(source, log));

    assert.ok(!("reserved" in payload(result)));
  });

  it("registers getBalance with its description and handler", async () => {
    const registrations: { name: string; description: string; handler: () => Promise<unknown> }[] = [];
    const server = {
      registerTool(name: string, options: { readonly description: string }, handler: () => Promise<unknown>) {
        registrations.push({ name, description: options.description, handler });
      },
    };

    registerGetBalance(server as unknown as McpServer, deps(fakeSource(), log));

    assert.equal(registrations.length, 1);
    const registration = registrations[0];
    assert.ok(registration !== undefined);
    assert.equal(registration.name, "getBalance");
    assert.match(registration.description, /^Gets consolidated figures across all configured bank connections\.\n\nUse this tool when:/);
    assert.ok((await registration.handler()) !== undefined);
  });
});
