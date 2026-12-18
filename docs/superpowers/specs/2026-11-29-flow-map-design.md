# The flow map

A page in the operations dashboard that draws Voltrieve as a map and animates every real request across it, slowed down so people can follow it. Approved approach: option 1, the API's own trace events streamed into the live feed.

## Why

The owner shows Voltrieve to clients, often in a room with one screen. The car needs that screen in full, so the room sees the answer but not what happened to get it. The flow map shows the path afterwards: the car asks, the model picks a tool that only the car has, the car runs it, the answer comes back. The goal is that a client understands the architecture, and sees why it is built this way, in a minute.

## Fit check

1. **Pillars.** Monitoring and operations (a live view of the system). Tool calls through the agent, and RAG and agentic RAG (it shows which tool and which knowledge base, in order). Clients and partner services (car, website, CLI, your own AI and the dealer system on one map).
2. **Enhancement.** A new page in the dashboard that already exists, fed by the live feed that already exists.
3. **Rules.** None bent.
   - 1, Microsoft's platform: nothing new outside it.
   - 2, three backends: it does not touch the agent. All three backends already emit the same trace events (the prompt agent runs the own loop's code, and the hosted agent forwards the loop's events), so the map works on all three. That is verified live, not assumed.
   - 3, a normal company: no new resource, no 3D library.
   - 4, secure: names from fixed lists only. See Privacy.
   - 5, receipts: the routing suite before and after, against the 10 s limit.
   - 6, easy to follow: a screenshot, a decision, the docs.
   - 7, made up: no change.
   - 8, cost: no new idle cost. It is a page in the dashboard's existing Static Web App.

## Goals

- Every request that happens while the page is open is drawn, in the order its steps really happened, with the real time of each step beside it.
- One request at a time: the camera moves to each hop, a packet travels it, and a panel explains the step in one plain sentence.
- Many at once (four or more waiting): no explanation per step. The map zooms out, packets run in parallel, and paths warm from cyan to ember with use. The panel names the busiest path.
- Requests that came while the map was not on screen wait. When the presenter comes back, the newest plays at once, marked as delayed with how long ago it happened, and the others are in the list. (Changed on 2026-12-18: playing them from the first made the presenter wait for what just happened. See the decision "The flow map shows the newest first, and loses nothing to a broken stream".)
- Replay: <kbd>R</kbd> replays the last request, and a click on one in the list replays that one. <kbd>Space</kbd> pauses, and <kbd>←</kbd> <kbd>→</kbd> step back and forth. The timeline segments can be clicked.

## Non-goals

- It plays nothing by itself. No scripted stories, no demo loop. An empty map says so.
- No history across reloads. The queue and the list live in the browser's memory and are gone when the page is closed. The API's feed already holds the last 50 turns, and the page reads those when it opens, like the Live page does.
- No new operations data. Live Metrics and the workbook stay the place for that.

## Anti-goals

- It must not slow a request down. Publishing a step is a dictionary and a non-blocking `put_nowait`, as for turns today. If a dashboard falls behind, steps are dropped for that dashboard, never waited for.
- It must not show anything that the logs do not already hold. No prompt text by default, no answer, no conversation id, no name.
- It must not invent a hop. A hop that cannot be told from the events is not drawn. The few hops that are inferred are listed below, and each comes from a fixed rule.

## Approaches

1. **The API streams its trace events into the live feed (chosen).** Every trace event the turn already makes (`backend_selected`, `model_called`, `server_tool_called`, `knowledge_base_retrieved`, `mcp_tool_called`, `client_tool_requested`, `final_answer_sent`, and the rest) also goes to the feed as a `step`. Real order, real times, all three backends, microseconds of cost.
2. **Read Application Insights.** The same data is there, but it arrives one to three minutes late. Not live.
3. **Draw from the turn summary.** The feed already lists each turn's tools and knowledge bases, with no backend change, but the order and timing would be guessed. A map whose point is "this is what really happened" must not guess.

The owner picked 1. The dealer service's own door does not pass the API, so the map also reads the dealer service's existing live stream (see Dealer).

## The design

### The API

- `LiveFeed.publish_step(turn_id, data)` sends `("step", {...})` to every subscriber. The entry holds only: `turn_id`, `seq`, `at`, `step`, `component`, `elapsed_ms`, and when present `tool`, `tools`, `knowledge_base`, `server`, `backend` and `duration_ms`. Fields are copied from a fixed list, never the whole event. `detail` is never copied: it can hold a conversation id.
- Tool names are checked against the names Voltrieve itself defines (the server tools, the client tools of the car and the website, the knowledge bases and the MCP servers it calls). A name not on that list is sent as `"other"`. A client can declare any tool name, so this keeps the feed to our own lists. (Builder's note, decided in review.)
- `seq` is one counter for everything the feed sends (turns, door calls, steps), so the page can order them. `at` is the server's clock, as on turns. (Decided in review.)
- `_Run` is given the job's `turn_id`. A `turn_expired` job sends no steps, as it is kept off the feed today.
- Steps are not kept in the feed's memory. Only live subscribers get them.
- The turn's `emit` calls it beside `_record`, in `api/app/turns.py`. A turn whose run is `private` still sends its steps, since they hold only checked tool names, as its log lines do today.
- `server_tool_returned` and `tools_parallel_started` are sent too. Tools run in parallel are drawn as parallel hops, and each ends when its `server_tool_returned` arrives.
- A subscriber's queue drops a `step` when it holds more than 150 items, and keeps the existing limit of 200 for turns and door calls, so turns are never lost to steps.
- `/admin/live` adds `event: step`. The existing Live page ignores events it does not know.

### The car round trip

A client tool pauses the turn: `client_tool_requested` names the tool, and the turn's entry goes from `running` to its end with outcome `client_tool`. The car's answer is a new job with the same `turn_id` and kind `tool_results`, which publishes `running` again. The map joins them into one request and draws, in between, the hop down to the car, the tool run in place, and the hop back up. Those three hops are inferred from the pair, and that is the first inferred rule.

### Door calls

A door call is published once, when it ends, with door, tool, app, result and elapsed time. The map draws it as your own AI → MCP doors → the door's target → back. For the car door the target is the car, through the API. For the customer door the target is the hops of the tool, for example Azure AI Search for a search. The door's internal hops are inferred from the door's name, and that is the second inferred rule. The `/mcp/runa` door is a whole turn, which the feed already shows as a turn.

### Dealer

- The map opens the dealer service's `/staff/events` stream beside `/admin/live`. That stream is the dealer page's: it needs the app role `Dealer.Manage` and the delegated scope `manage_as_user` on the dealer service's registration. When the person lacks either, dealer door calls are simply not drawn, and the page says so in one line.
- The parser sorts each log entry by where it came from, and then keeps only `kind` and that source:
  - **API**: `who` is Runa's name (`routes.py`). Already drawn from the API's steps, so it is skipped.
  - **Door**: `client` is set and `who` is not Runa (`door.py`, `client=who.app`). Drawn as your own AI → Dealer service → Dealer page → back.
  - **Staff page**: neither (`staff.py`, for example `stock_changed`, `delivered`, `reset`). Drawn as Dealer page → Dealer service.
  - `who`, `city`, `model`, `number` and `client` are dropped in the parser, before anything is kept in the page. (Decided in review.)
- Changes this needs:
  - The dealer service allows the dashboard's origin (CORS, only that origin, only `GET` and the `Authorization` header).
  - The dashboard's app registration gets the delegated permission `manage_as_user` on the dealer service, in the Entra setup script, with admin consent. The page asks for that token separately with `acquireTokenSilent`, after the dashboard's own sign-in, so a missing consent never breaks the Live page.
- These are the only changes outside the API and the dashboard.

### Mapping steps to the map

One table in the page, `flowmap/hops.ts`, turns events into hops. It is the only place that knows the map's layout. For example:

| Event | Hop |
| --- | --- |
| turn `running`, kind `message` | client → API → Agent |
| `model_called` | Agent → Foundry model → Agent |
| `server_tool_called` with a search or knowledge tool, or `knowledge_base_retrieved` | Agent → Azure AI Search |
| `server_tool_called` with a dealer tool (prices, stock, orders, test drives) | Agent → Dealer service, then Dealer service → Dealer page |
| `client_tool_requested` | Agent → API → client |
| `conversation_created` | API → Conversations |
| the turn's final entry in the feed (any outcome but `running`) | Agent → API → client |

A tool name that is not in the table, and `"other"`, is drawn as a step in place at the Agent, never guessed onto another part. A step that was dropped for a slow dashboard is simply missing: the map draws what it got.

If the hosted agent turns out not to forward some of these steps, the map draws less for it, from what does arrive, and the gap goes in the comparison of the backends as a finding. (Decided in review.)

### The page

- A third tab, **Flow map**, in `clients/dashboard`, for the same `Dashboard.View` role. The map is a canvas, drawn as in the prototype: a tilted plane, five zones, blocks for the parts, packets that arc between them.
- The page code is split in three: `hops.ts` (events to hops, no drawing), `player.ts` (the queue, replay, pause and step, flow mode, no drawing), and `draw.ts` (the canvas). The first two are tested without a browser.
- Timing: a hop takes about 1.7 s on screen and a step in place 1.5 s, and a finished request stays 2.2 s. In flow mode a hop takes 0.43 s.
- The prompt is shown, masked, only when the presenter turns on prompts, as on the Live page. It is off by default.
- It needs a large screen. Below 1024 pixels wide it says so.

```mermaid
flowchart LR
    T["A turn<br/>(any backend)"] -->|"trace event"| E["emit in turns.py"]
    E -->|"log line, span"| AI["Application Insights"]
    E -->|"publish_step<br/>names only"| F["LiveFeed<br/>in memory"]
    F -->|"event: step"| L["/admin/live"]
    D["Dealer service"] -->|"/staff/events<br/>kind, client"| M
    L --> M["Flow map page<br/>hops, player, draw"]
```

## Privacy

The step entry is built from a fixed list of fields, and a test fails if any other field gets through. The same test sends a step whose `detail` holds a marker, and checks that the marker reaches no subscriber, and that a client tool with a made-up name arrives as `"other"`. The dealer parser drops names, cities and order numbers, with a test.

## What is measured

- The routing suite against the 10 s time to first text, before and after, on all three backends, kept in `docs/evidence/`.
- One request of each kind live on all three backends, with the steps the map received: a car client tool, a website question with search and prices, a door call to the car, and a dealer door call.
- 30 requests at once, to see that flow mode holds and no turn is dropped.

Not verified until then: the hosted agent's steps (assumed to be the loop's, from the code), and the dealer stream with a person who lacks `Dealer.Staff`.

## Left to the builder

- The exact look, within the prototype's: colors from the dashboard's own tokens, and light and dark.
- Whether the queue limit is 150 or a little different, as long as turns are never dropped for steps.
- The wording of the step sentences, in the docs' plain style.

## Prototype

A throwaway prototype with made-up requests was approved by the owner on 2026-11-29. It is not in the repository.
