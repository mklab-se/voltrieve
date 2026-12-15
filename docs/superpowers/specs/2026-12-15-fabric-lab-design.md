# The Fabric lab

A lab that puts Voltrieve's tables in Microsoft Fabric, so that a Copilot Studio agent can answer questions about numbers through a Fabric data agent. Status: proposed. The owner asked for the lab and its tables in the repository on 2026-12-15, so this write-up comes on the same branch as the work, and merging the branch is the approval.

## Why

Runa answers from documents and from the dealer's tools. Companies also ask their data for numbers: sales by city, stock by part, this year against last. On Microsoft's platform that question goes to a semantic model, and the way an agent reaches one is a Fabric data agent. Voltrieve shows none of this today. A client who builds on Microsoft 365 Copilot and Copilot Studio meets it early.

The lab is a first, cheap step: the tables, a guide by hand and an answer key. It finds out what works before anything is added to `azd up` or to Runa.

## Fit check

1. **Pillars.** RAG and agentic RAG (a third kind of source beside documents and tools, and an agent that decides when to use it). Clients and partner services (a Copilot Studio agent in Teams). Evaluation and quality (an answer key that a test holds). Identity, authorization and security later, with row-level security.
2. **New.** A new part: Fabric is not in Voltrieve today. The tables extend the data generator that exists.
3. **Rules.**
   - 1, Microsoft's platform: Fabric, Power BI, Copilot Studio and Teams. Fits.
   - 2, three backends: **does not apply yet.** The lab does not touch Runa. How the own loop, the prompt agent and the hosted agent reach a data agent is an open question, listed below.
   - 3, a normal company and one `azd up`: **bent on purpose.** The lab is done by hand in the portals, and `azd up` creates none of it. See Decisions.
   - 4, secure: no keys. The data agent reads only. The made-up tables hold no person.
   - 5, receipts: **not met yet.** Nothing is run live. The answer key is counted from the files and held by a test, and the guide lists everything as not verified. The first live run goes in `docs/evidence/`.
   - 6, easy to follow: a guide with a diagram, decisions, and the README's status.
   - 7, made up: the sales are generated from a fixed seed. No real company or person.
   - 8, cost: no standing cost while the capacity is paused. An F2 that runs is about 263 USD a month at list price, more than three times what Voltrieve idles at. The guide says so and says to pause.

## Goals

- Eight tables as CSV, written by the data generator, the same on every run.
- A guide that takes a person from an empty tenant to a Copilot Studio agent in Teams that answers from the semantic model.
- An answer key of about fifteen questions, counted from the files, that a test keeps true.

## Non-goals

- No Bicep, no hook and nothing in `azd up`.
- No change to Runa, the API or the three backends.
- No report. A semantic model is enough for an agent.
- No row-level security yet.

## The design

### The tables

`data/generator/src/voltrieve_data/fabric_tables.py` builds a small star schema from the catalog, the parts and the dealer's stock: `dim_model`, `dim_city`, `dim_part`, `dim_date`, `bridge_part_model`, `fact_car_stock`, `fact_part_stock` and `fact_car_sales`. `voltrieve-data fabric` writes them to `data/generated/fabric/`, and `voltrieve-data generate` does too. They are not in the manifest, so the search upload does not take them.

Voltrieve has no sales history, so `fact_car_sales` is made up: 24 months from December 2024, from weights per model, city, trim, drive and channel, a season and a small growth, with `random.Random` on a fixed seed. Each price is `Catalog.trim_price` for Sweden.

### The guide

`docs/fabric-lab.md`: what you need and what it costs, the tables, three parts of steps (lakehouse, semantic model, data agent and Copilot Studio), the answer key and what is not verified.

### The tests

`data/generator/tests/test_fabric_tables.py`: the tables are the same on every run, the files in the repository are what the generator writes, every key points at a row, the stock matches the dealer's files, every sale costs what the price list says, and the answer key in the guide holds.

## Open questions

- Which column types does Load to Tables give the CSV columns?
- Does the data agent reach the answer key, and in Swedish?
- How would each of Runa's backends reach the data agent? A prompt agent may have a tool for it in Foundry, and the own loop and the hosted agent may need a client. Not looked at.
- Can the workspace, lakehouse, model and data agent be created as code?
- Can the capacity be paused by a schedule or a hook, so that a forgotten F2 costs little?
- Microsoft says a Copilot Studio agent with a connected Fabric data agent is not supported in Microsoft 365 Copilot, only validated for Teams. Is there another way into Microsoft 365 Copilot?

## Next steps, each with its own design

1. Run the lab live and keep the result in `docs/evidence/`.
2. Row-level security: a dealer in Göteborg sees Göteborg only, with User authentication against Agent author authentication.
3. Runa and the data agent, on all three backends.
4. The Fabric items as code, and the capacity in Bicep, off by default.
