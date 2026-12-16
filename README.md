# Concert tickets on an allowance

An AI agent shops for two concert tickets from a wish list. It can only spend
through a [Basis Theory Agentic Payments](https://developers.basistheory.com/docs/guides/agentic/overview)
allowance: $300, good until Friday at 6pm. The agent never sees a card number.
Each time it wants to pay, it asks Basis Theory for a one-time credential for an
exact amount at a named seller, and Basis Theory says yes or no.

![Claude starts down the wish list and the first purchase is refused](docs/1-agent-shops.jpg)

A full run, start to finish:

![The agent is refused, skips a sold-out show, buys its third choice, and two stress tests are refused](docs/demo.gif)

| Step | What the agent tries | Result |
|---|---|---|
| 1 | Two Meshuggah tickets, $320 | Refused: `ALLOWANCE_AMOUNT_EXCEEDED` |
| 2 | St. Vincent at the Met | Sold out, nothing spent |
| 3 | Two Deftones tickets, $244 | Approved, $56 left |
| 4 | One more Meshuggah ticket, $160 | Refused: `ALLOWANCE_AMOUNT_EXCEEDED` |
| 5 | A $35 ticket after the deadline | Refused: `ALLOWANCE_EXPIRED` |

The limit and the deadline are enforced by Basis Theory, not by the agent.

Steps 1 to 3 are the agent doing its job. Steps 4 and 5 are stress tests: the
app forces a purchase the agent was never asked to make, to show the allowance
holds even if the agent misbehaves.

![The third choice is approved, then two stress tests are refused](docs/2-approved-and-stress-tests.jpg)

## The agent

With an Anthropic API key, Claude is the agent. It gets three tools: list the
wish list, check tickets, and request payment. It is never told the spending
limit and never sees a card number. It finds out a purchase is too expensive
the same way a person would: the payment is refused.

Without an Anthropic key, the agent follows a fixed script in the same order.

## What happens when you click

Claude asks, the server calls, Basis Theory decides. Claude never talks to
Basis Theory and never holds a key or a card.

```mermaid
sequenceDiagram
    participant You
    participant Server as This app's server
    participant Claude
    participant BT as Basis Theory
    You->>Server: Grant the allowance
    Server->>BT: Store test card, register it, create $300 allowance, approve
    You->>Server: Send your agent
    Server->>Claude: The task and three tools
    Claude->>Server: request_payment(meshuggah, 2 tickets)
    Server->>BT: One-time card for $320 at SeatGeek?
    BT-->>Server: Refused, ALLOWANCE_AMOUNT_EXCEEDED
    Server-->>Claude: refused
    Claude->>Server: request_payment(deftones, 2 tickets)
    Server->>BT: One-time card for $244 at NightOut?
    BT-->>Server: Approved, one-time card
    Server-->>Claude: approved
```

**"Grant the allowance" makes four calls to Basis Theory:**

1. `POST /tokens` stores the test card and returns a token.
2. `POST /agentic/payment-methods` registers that token for agent use.
3. `POST /agentic/allowances` creates the allowance: $300, with a deadline.
4. `POST /agentic/allowances/{id}/verify` approves it. In production this is the
   cardholder's passkey in their own browser. Test tenants accept a shortcut.

**"Send your agent" goes like this:**

1. The server sends Claude the task and three tools.
2. Claude decides to request payment for a show.
3. The server, not Claude, calls `POST /agentic/allowances/{id}/credentials`
   with the exact amount and the seller.
4. Basis Theory answers with a one-time card, or refuses with a code such as
   `ALLOWANCE_AMOUNT_EXCEEDED` or `ALLOWANCE_EXPIRED`.
5. The server tells Claude only "approved" or "refused". The one-time card stays
   on the server.

All four Basis Theory calls live in `basisTheory.js`.

## Run it

Needs Node 20.6 or later. No packages to install.

1. In a Basis Theory **test** tenant, create a private application.
2. Copy `.env.example` to `.env` and paste the key after `BT_PRIVATE_KEY=`.
   To use Claude as the agent, also paste an Anthropic key after `ANTHROPIC_API_KEY=`.
3. Start it, then open http://localhost:3000

   ```
   node --env-file=.env server.js
   ```

   (`npm start` does the same thing. On Windows PowerShell, `npm` may be blocked
   by the script execution policy; the `node` command above always works.)

## How it is put together

- `shows.js`: the wish list and the task.
- `agent.js`: the agent, in two versions: Claude with tools, and a fixed script.
- `basisTheory.js`: the four API calls (register card, create allowance, approve, mint credential).
- `server.js`: a small web server with no dependencies.
- `public/index.html`: the page, including the tile dithering.

## The look

The page borrows from the first Macintosh: window frames with pinstriped title
bars, hard shadows, a menu bar, and 1-bit pixel art. The wish-list tiles are
drawn in code and then run through Atkinson dithering, the method used on the
original Mac. The color comes from a custom palette of purples, pinks and blues.

To use your own pictures for the tiles, add `meshuggah.jpg`, `st-vincent.jpg`
and `deftones.jpg` to `public/images/` and the page will dither them the same
way. Only add images you have the right to publish, and credit them here.

## Test mode only

Everything runs against `api.test.basistheory.com`, where each rail is a mock
provider. No real card is charged and no tickets are bought. The customer's
passkey approval is replaced by the test-only `submit_passkey` shortcut; in
production the customer approves in their own browser.

Prices are all-in per ticket as listed on December 15, 2026, and resale prices
change daily.

## How it came together

I built this in three steps, on purpose.

**A terminal sketch.** The first version was a short Python script that printed
each attempt and its result. It was enough to check the idea and read the docs
closely. I then rebuilt it as a JavaScript web app, because that is where I work
and where most of Basis Theory's developers are.

**A web app with no AI.** The agent was a plain script that worked down the wish
list in order. That let me get the Basis Theory side right against the real API:
the allowance, the approval, the refusals. Every rule in the demo already held
at this point.

**Then, with Claude.** I replaced the script with Claude and gave it three
tools: list the wish list, check tickets, request payment. The payments code did
not change at all. Claude is never told the limit, so it learns a purchase costs
too much the same way the script did, by being refused.

The takeaway: the allowance is what keeps the spending safe, not the agent. You
can swap in a smarter agent, or a worse one, and the limit still holds.

Both agents are still in the code. Run it without an Anthropic key and you get
the script.

## How I built this

I used Claude as my coding agent. I chose the story, the stack and the design,
and tested it on my own machine against a Basis Theory test tenant; Claude wrote
the implementation and tests from that direction.

## Tests

`node --test` checks the demo's own logic against a stand-in that follows the
documented rules. It does not call Basis Theory.
