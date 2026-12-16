// A small client for Basis Theory Agentic Payments (test tenant).
// Docs: https://developers.basistheory.com/docs/guides/agentic/overview
import { randomUUID } from "node:crypto";

const API = "https://api.test.basistheory.com";

// Basis Theory's published happy-path Visa test card.
const TEST_CARD = {
  number: "4242424242424242",
  expiration_month: 12,
  expiration_year: 2030,
  cvc: "123",
};

export class BasisTheoryError extends Error {
  constructor(status, body) {
    super(`${status} ${body?.type ?? "UNKNOWN"}: ${body?.title ?? ""}`);
    this.status = status;
    this.type = body?.type ?? "UNKNOWN";
    this.title = body?.title ?? "";
    this.body = body;
  }
}

const money = (value) => ({ value: Number(value).toFixed(2), currency: "USD" });

export function createClient({ privateKey, publicKey, fetchImpl = fetch }) {
  async function call(method, path, { key = privateKey, body, idempotent = false } = {}) {
    const headers = { "BT-API-KEY": key, "Content-Type": "application/json" };
    if (idempotent) headers["BT-IDEMPOTENCY-KEY"] = randomUUID();
    const response = await fetchImpl(API + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let parsed = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { type: "UNKNOWN", title: text.slice(0, 200) };
    }
    if (!response.ok) throw new BasisTheoryError(response.status, parsed);
    return parsed;
  }

  return {
    // Step 1: vault a card and register it for agent use.
    async registerTestCard(email) {
      const token = await call("POST", "/tokens", { body: { type: "card", data: TEST_CARD } });
      return call("POST", "/agentic/payment-methods", {
        idempotent: true,
        body: {
          source: { type: "basis_theory_card_token", token_id: token.id },
          consumer: { email },
        },
      });
    },

    // Step 2: the spending mandate. No merchant here, so the agent must name
    // the seller on every purchase.
    createAllowance({ paymentMethodId, limit, description, expiresAt }) {
      return call("POST", "/agentic/allowances", {
        idempotent: true,
        body: {
          payment_method_id: paymentMethodId,
          amount: money(limit),
          description,
          expires_at: expiresAt.toISOString(),
        },
      });
    },

    // Step 3: the customer says yes. In production this is a passkey prompt in
    // the customer's own browser. Test tenants accept this shortcut instead.
    approveAllowance(allowanceId, rail) {
      return call("POST", `/agentic/allowances/${allowanceId}/verify`, {
        key: publicKey || privateKey,
        body: {
          rail: rail.rail,
          provider: rail.provider,
          action: "submit_passkey",
          assurance_data: { result: "approved" },
        },
      });
    },

    // Step 4: the only thing the agent can do. Ask for a one-time credential
    // for an exact amount at a named seller.
    mintCredential(allowanceId, rail, { amount, seller, format }) {
      return call("POST", `/agentic/allowances/${allowanceId}/credentials`, {
        idempotent: true,
        body: {
          rail: rail.rail,
          provider: rail.provider,
          amount: money(amount),
          merchant: { name: seller.name, url: seller.url },
          credential: { format },
        },
      });
    },

    getAllowance(allowanceId) {
      return call("GET", `/agentic/allowances/${allowanceId}`);
    },

    changeExpiry(allowanceId, expiresAt) {
      return call("PATCH", `/agentic/allowances/${allowanceId}`, {
        body: { expires_at: expiresAt.toISOString() },
      });
    },
  };
}

export function pickRail(rails = []) {
  const rail = rails.find((r) => r.rail === "agentic-token" && r.status !== "error");
  if (!rail) {
    throw new Error("This allowance has no usable card-network rail (agentic-token).");
  }
  return rail;
}

export function pickFormat(rail) {
  const formats = rail.credential_formats ?? [];
  return ["card", "network-token"].find((f) => formats.includes(f)) ?? "card";
}
