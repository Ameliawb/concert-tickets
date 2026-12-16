// The shopping agent. Each time it wants to pay, it asks Basis Theory for a
// one-time credential. It never sees the card and has no other way to spend.
//
// Two versions live here:
//   shop()       a fixed script that works down the wish list
//   claudeShop() Claude decides what to do, using three tools
import { BasisTheoryError } from "./basisTheory.js";

const REASONS = {
  ALLOWANCE_AMOUNT_EXCEEDED: "That costs more than the allowance has left.",
  ALLOWANCE_EXPIRED: "The allowance ran out of time.",
  ALLOWANCE_CANCELLED: "The allowance was cancelled.",
  RAIL_NOT_ACTIVE: "The customer has not approved this allowance yet.",
};

export async function tryToBuy({ client, allowanceId, rail, format, show, tickets }) {
  const amount = show.pricePerTicket * tickets;
  const base = {
    show: show.id,
    title: `${tickets} × ${show.artist}, ${show.venue}`,
    seller: show.seller.name,
    amount,
  };
  if (!show.available) {
    return { ...base, outcome: "skipped", code: null, message: show.note };
  }
  try {
    const credential = await client.mintCredential(allowanceId, rail, {
      amount,
      seller: show.seller,
      format,
    });
    return {
      ...base,
      outcome: "approved",
      code: null,
      credentialId: credential.id,
      message: "Basis Theory issued a one-time card for exactly this amount.",
    };
  } catch (error) {
    if (!(error instanceof BasisTheoryError)) throw error;
    return {
      ...base,
      outcome: "refused",
      code: error.type,
      message: REASONS[error.type] ?? error.title ?? "Basis Theory refused the request.",
    };
  }
}

// Scripted agent: work down the wish list until one purchase is approved.
export async function shop({ client, allowanceId, rail, format, shows, tickets }) {
  const events = [];
  for (const show of shows) {
    const event = await tryToBuy({ client, allowanceId, rail, format, show, tickets });
    events.push(event);
    if (event.outcome === "approved") break;
  }
  return events;
}

// ---------------------------------------------------------------------------
// Claude as the agent
// ---------------------------------------------------------------------------

const TOOLS = [
  {
    name: "list_wish_list",
    description: "List the shows the person wants to see, in their order of preference.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "check_tickets",
    description:
      "Look up whether tickets are available for a show, the all-in price per ticket, and the seller.",
    input_schema: {
      type: "object",
      properties: { show_id: { type: "string" } },
      required: ["show_id"],
    },
  },
  {
    name: "request_payment",
    description:
      "Ask the payment provider for a one-time card to buy tickets. The provider checks the " +
      "person's allowance and either approves the exact total or refuses it. This is the only way to pay.",
    input_schema: {
      type: "object",
      properties: {
        show_id: { type: "string" },
        tickets: { type: "integer", minimum: 1 },
      },
      required: ["show_id", "tickets"],
    },
  },
];

const systemPrompt = (task) =>
  `You are a shopping agent buying concert tickets for a person.

The task: buy ${task.tickets} tickets to ONE show from their wish list, following their order of preference.

How you work:
- Start by listing the wish list.
- For each show in order, check tickets, then request payment for ${task.tickets} tickets if they are available.
- You do not know the person's spending limit. The payment provider enforces it. If a payment is refused, accept that and move to the next show. Never retry the same purchase and never ask for fewer tickets.
- Stop as soon as one purchase is approved, or when the list runs out.
- Before each tool call, say what you are doing in one short plain sentence.
- Finish with one sentence telling the person what you bought or why you could not.`;

export async function claudeShop({
  anthropicKey,
  model,
  fetchImpl = fetch,
  client,
  allowanceId,
  rail,
  format,
  shows,
  task,
  maxTurns = 12,
}) {
  const events = [];
  const messages = [{ role: "user", content: "Please get my tickets." }];
  const findShow = (id) => shows.find((s) => s.id === id);

  async function runTool(name, input) {
    if (name === "list_wish_list") {
      return shows.map(({ id, artist, venue, date }, i) => ({ rank: i + 1, id, artist, venue, date }));
    }
    const show = findShow(input.show_id);
    if (!show) return { error: `No show with id ${input.show_id}` };
    if (name === "check_tickets") {
      if (!show.available) {
        events.push(await tryToBuy({ client, allowanceId, rail, format, show, tickets: task.tickets }));
      }
      return {
        available: show.available,
        price_per_ticket_all_in: show.pricePerTicket,
        seller: show.seller.name,
        note: show.note,
      };
    }
    if (name === "request_payment") {
      const event = await tryToBuy({ client, allowanceId, rail, format, show, tickets: input.tickets });
      if (event.outcome !== "skipped") events.push(event);
      return { outcome: event.outcome, reason: event.message, code: event.code };
    }
    return { error: `Unknown tool ${name}` };
  }

  for (let turn = 0; turn < maxTurns; turn++) {
    const response = await fetchImpl("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": anthropicKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        system: systemPrompt(task),
        tools: TOOLS,
        messages,
      }),
    });
    const reply = await response.json();
    if (!response.ok) {
      throw new Error(`Claude API error: ${reply?.error?.message ?? response.status}`);
    }

    messages.push({ role: "assistant", content: reply.content });
    const results = [];
    for (const block of reply.content) {
      if (block.type === "text" && block.text.trim()) {
        events.push({ outcome: "says", message: block.text.trim() });
      }
      if (block.type === "tool_use") {
        const output = await runTool(block.name, block.input ?? {});
        results.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(output) });
      }
    }
    if (reply.stop_reason !== "tool_use" || results.length === 0) break;
    messages.push({ role: "user", content: results });
  }
  return events;
}
