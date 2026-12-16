// Concert tickets on an allowance: a small demo of Basis Theory Agentic Payments.
// Run with: npm start   (reads keys from .env)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

import { claudeShop, shop, tryToBuy } from "./agent.js";
import { BasisTheoryError, createClient, pickFormat, pickRail } from "./basisTheory.js";
import { SHOWS, TASK } from "./shows.js";

const PUBLIC_DIR = join(fileURLToPath(new URL(".", import.meta.url)), "public");
const TYPES = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".jpg": "image/jpeg",
  ".png": "image/png",
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function nextFridayAt6pm(now = new Date()) {
  const deadline = new Date(now);
  deadline.setHours(18, 0, 0, 0);
  const daysAhead = (5 - deadline.getDay() + 7) % 7;
  deadline.setDate(deadline.getDate() + daysAhead);
  if (deadline <= now) deadline.setDate(deadline.getDate() + 7);
  return deadline;
}

export function createApp({ client, shows = SHOWS, task = TASK, wait = sleep, claude = null }) {
  let session = null;

  async function balance() {
    const allowance = await client.getAllowance(session.allowanceId);
    return {
      limit: task.limit,
      spent: Number(allowance.amount_spent?.value ?? 0),
      available: Number(allowance.amount_available?.value ?? 0),
      expiresAt: allowance.expires_at ?? session.expiresAt,
    };
  }

  const needSession = () => {
    if (!session) throw new Error("Grant the allowance first.");
  };

  return {
    info() {
      return {
        task,
        shows,
        ready: Boolean(session),
        agent: claude ? `Claude (${claude.model})` : "Scripted (no AI)",
      };
    },

    async grant() {
      const paymentMethod = await client.registerTestCard("shopper@example.com");
      const expiresAt = nextFridayAt6pm();
      const allowance = await client.createAllowance({
        paymentMethodId: paymentMethod.id,
        limit: task.limit,
        description: task.description,
        expiresAt,
      });
      const rail = pickRail(allowance.rails);
      if (rail.status === "pending_verification") {
        await client.approveAllowance(allowance.id, rail);
      }
      session = {
        allowanceId: allowance.id,
        rail,
        format: pickFormat(rail),
        expiresAt: expiresAt.toISOString(),
      };
      return { allowanceId: allowance.id, rail: `${rail.rail}/${rail.provider}`, ...(await balance()) };
    },

    async shop() {
      needSession();
      const events = claude
        ? await claudeShop({ ...claude, client, ...session, shows, task })
        : await shop({ client, ...session, shows, tickets: task.tickets });
      return { events, ...(await balance()) };
    },

    // Stress test: the agent tries one more purchase it was never asked for.
    async overspend() {
      needSession();
      const event = await tryToBuy({ client, ...session, show: shows[0], tickets: 1 });
      return { events: [event], ...(await balance()) };
    },

    // Stress test: move the deadline to a few seconds from now, let it pass,
    // then try a purchase small enough to fit the money that is left.
    async fastForward() {
      needSession();
      await client.changeExpiry(session.allowanceId, new Date(Date.now() + 6000));
      await wait(9000);
      const cheapest = { ...shows.find((s) => s.id === "st-vincent"), available: true };
      const event = await tryToBuy({ client, ...session, show: cheapest, tickets: 1 });
      return { events: [event], ...(await balance()) };
    },

    reset() {
      session = null;
      return { ok: true };
    },
  };
}

async function serveStatic(pathname, response) {
  const file = pathname === "/" ? "index.html" : normalize(pathname).replace(/^[/\\]+/, "");
  const fullPath = join(PUBLIC_DIR, file);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    response.writeHead(403).end();
    return;
  }
  try {
    const data = await readFile(fullPath);
    response.writeHead(200, { "Content-Type": TYPES[extname(fullPath)] ?? "text/plain" });
    response.end(data);
  } catch {
    response.writeHead(404).end("Not found");
  }
}

function start() {
  const privateKey = process.env.BT_PRIVATE_KEY;
  if (!privateKey) {
    console.error("BT_PRIVATE_KEY is missing. Copy .env.example to .env and add your test keys.");
    process.exit(1);
  }
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const app = createApp({
    client: createClient({ privateKey, publicKey: process.env.BT_PUBLIC_KEY }),
    claude: anthropicKey
      ? { anthropicKey, model: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5" }
      : null,
  });
  const routes = {
    "GET /api/info": () => app.info(),
    "POST /api/grant": () => app.grant(),
    "POST /api/shop": () => app.shop(),
    "POST /api/overspend": () => app.overspend(),
    "POST /api/fast-forward": () => app.fastForward(),
    "POST /api/reset": () => app.reset(),
  };

  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    const handler = routes[`${request.method} ${pathname}`];
    if (!handler) return serveStatic(pathname, response);
    try {
      const result = await handler();
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(result));
    } catch (error) {
      const fromBasisTheory = error instanceof BasisTheoryError;
      console.error(error.message, fromBasisTheory ? JSON.stringify(error.body) : "");
      response.writeHead(fromBasisTheory ? 502 : 400, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          error: error.message,
          code: fromBasisTheory ? error.type : null,
          detail: fromBasisTheory ? error.body : null,
        }),
      );
    }
  });

  const port = Number(process.env.PORT ?? 3000);
  server.listen(port, "127.0.0.1", () => {
    console.log(`Concert tickets demo running at http://localhost:${port}`);
    console.log(`Agent: ${app.info().agent}`);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) start();
