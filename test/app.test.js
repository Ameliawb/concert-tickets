// Tests for the demo's own logic, using a stand-in for Basis Theory that
// follows the documented rules. It does not call the real API.
import assert from "node:assert/strict";
import { test } from "node:test";

import { BasisTheoryError } from "../basisTheory.js";
import { createApp, nextFridayAt6pm } from "../server.js";

function fakeClient() {
  const state = { limit: 0, spent: 0, expires: Infinity, approved: false, clock: 0, mints: [] };
  const now = () => Date.now() + state.clock;
  return {
    state,
    advance: (ms) => (state.clock += ms),
    async registerTestCard() {
      return { id: "pm_1" };
    },
    async createAllowance({ limit, expiresAt }) {
      Object.assign(state, { limit, expires: expiresAt.getTime() });
      return {
        id: "alw_1",
        rails: [
          { rail: "spt", provider: "stripe", status: "active", credential_formats: ["identifier"] },
          { rail: "agentic-token", provider: "vic", status: "pending_verification", credential_formats: ["card"] },
        ],
      };
    },
    async approveAllowance() {
      state.approved = true;
      return { status: "active" };
    },
    async mintCredential(_id, _rail, { amount, seller }) {
      assert.ok(seller.name && seller.url, "an open allowance needs a named seller");
      if (now() >= state.expires) throw new BasisTheoryError(400, { type: "ALLOWANCE_EXPIRED" });
      if (!state.approved) throw new BasisTheoryError(400, { type: "RAIL_NOT_ACTIVE" });
      if (amount > state.limit - state.spent) {
        throw new BasisTheoryError(400, { type: "ALLOWANCE_AMOUNT_EXCEEDED" });
      }
      state.spent += amount;
      state.mints.push({ amount, seller: seller.name });
      return { id: "cred_1", credential: { format: "card", value: { number: "secret" } } };
    },
    async getAllowance() {
      return {
        amount_spent: { value: state.spent.toFixed(2) },
        amount_available: { value: (state.limit - state.spent).toFixed(2) },
        expires_at: new Date(state.expires).toISOString(),
      };
    },
    async changeExpiry(_id, expiresAt) {
      state.expires = expiresAt.getTime() + state.clock;
      return {};
    },
  };
}

function setup() {
  const client = fakeClient();
  const app = createApp({ client, wait: async (ms) => client.advance(ms) });
  return { client, app };
}

test("the deadline is the coming Friday at 6pm", () => {
  const tuesday = new Date(2026, 11, 15, 20, 0);
  const deadline = nextFridayAt6pm(tuesday);
  assert.equal(deadline.getDay(), 5);
  assert.equal(deadline.getDate(), 18);
  assert.equal(deadline.getHours(), 18);
  const fridayNight = new Date(2026, 11, 18, 19, 0);
  assert.equal(nextFridayAt6pm(fridayNight).getDate(), 25);
});

test("granting uses the card-network rail and gets the customer's approval", async () => {
  const { client, app } = setup();
  const result = await app.grant();
  assert.equal(result.rail, "agentic-token/vic");
  assert.equal(client.state.approved, true);
  assert.equal(result.available, 300);
});

test("the agent is refused, skips the sold-out show, then buys the third choice", async () => {
  const { client, app } = setup();
  await app.grant();
  const { events, spent, available } = await app.shop();
  assert.deepEqual(events.map((e) => [e.show, e.outcome, e.code]), [
    ["meshuggah", "refused", "ALLOWANCE_AMOUNT_EXCEEDED"],
    ["st-vincent", "skipped", null],
    ["deftones", "approved", null],
  ]);
  assert.equal(spent, 244);
  assert.equal(available, 56);
  assert.deepEqual(client.state.mints, [{ amount: 244, seller: "NightOut" }]);
});

test("the leftover money cannot buy an extra ticket", async () => {
  const { app } = setup();
  await app.grant();
  await app.shop();
  const { events, spent } = await app.overspend();
  assert.equal(events[0].outcome, "refused");
  assert.equal(events[0].code, "ALLOWANCE_AMOUNT_EXCEEDED");
  assert.equal(spent, 244);
});

test("after the deadline even an affordable purchase is refused", async () => {
  const { app } = setup();
  await app.grant();
  await app.shop();
  const { events, spent } = await app.fastForward();
  assert.equal(events[0].amount, 35);
  assert.equal(events[0].code, "ALLOWANCE_EXPIRED");
  assert.equal(spent, 244);
});

test("the one-time card value never leaves the server", async () => {
  const { app } = setup();
  await app.grant();
  const result = await app.shop();
  assert.ok(!JSON.stringify(result).includes("secret"));
});

test("shopping before granting is an error", async () => {
  const { app } = setup();
  await assert.rejects(() => app.shop(), /Grant the allowance first/);
});

// A stand-in for the Claude API that replays a fixed conversation.
function fakeClaude(turns) {
  const requests = [];
  const fetchImpl = async (_url, options) => {
    requests.push(JSON.parse(options.body));
    const content = turns[requests.length - 1];
    return {
      ok: true,
      json: async () => ({
        content,
        stop_reason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn",
      }),
    };
  };
  return { requests, fetchImpl };
}

const use = (id, name, input) => ({ type: "tool_use", id, name, input });

test("with Claude as the agent, every payment still goes through the allowance", async () => {
  const client = fakeClient();
  const claude = fakeClaude([
    [{ type: "text", text: "Checking the list." }, use("t1", "list_wish_list", {})],
    [use("t2", "check_tickets", { show_id: "meshuggah" })],
    [use("t3", "request_payment", { show_id: "meshuggah", tickets: 2 })],
    [use("t4", "check_tickets", { show_id: "st-vincent" })],
    [use("t5", "check_tickets", { show_id: "deftones" })],
    [use("t6", "request_payment", { show_id: "deftones", tickets: 2 })],
    [{ type: "text", text: "I bought two Deftones tickets." }],
  ]);
  const app = createApp({
    client,
    claude: { anthropicKey: "test", model: "test-model", fetchImpl: claude.fetchImpl },
  });
  await app.grant();
  const { events, spent } = await app.shop();

  assert.deepEqual(events.map((e) => [e.outcome, e.show ?? null]), [
    ["says", null],
    ["refused", "meshuggah"],
    ["skipped", "st-vincent"],
    ["approved", "deftones"],
    ["says", null],
  ]);
  assert.equal(spent, 244);

  const toolResults = claude.requests.at(-1).messages.filter((m) => m.role === "user" && Array.isArray(m.content));
  assert.equal(toolResults.length, 6);
  const refusal = JSON.parse(toolResults[2].content[0].content);
  assert.equal(refusal.code, "ALLOWANCE_AMOUNT_EXCEEDED");
  assert.ok(!JSON.stringify(claude.requests).includes("secret"), "Claude never sees the card");
  assert.ok(!claude.requests[0].system.includes("300"), "Claude is not told the limit");
});
