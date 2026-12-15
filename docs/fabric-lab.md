# The Fabric lab: numbers for an agent

Runa answers from documents (Azure AI Search) and from the dealer service (tools). A third kind of question is about numbers: how many Fjord were sold in Göteborg last quarter, or which parts are out of stock in Uppsala. This lab puts Voltrieve's tables in Microsoft Fabric and lets a Copilot Studio agent answer such questions through a Fabric data agent.

**It is a lab, done by hand in the portals. Nothing here has been run live yet, and `azd up` creates none of it.** The steps come from Microsoft's documentation as read on 2026-12-15. The answer key is counted from the files, and a test holds it.

```mermaid
flowchart LR
    Repo["Voltrieve repository<br/>catalog, parts, dealer stock"]
    Gen["voltrieve-data fabric<br/>8 CSV files"]
    Lake["Lakehouse in OneLake<br/>8 Delta tables"]
    Model["Semantic model, Direct Lake<br/>relationships and measures"]
    DA["Fabric data agent<br/>writes DAX, reads only"]
    CS["Copilot Studio agent<br/>hands number questions over"]
    Teams["Microsoft Teams"]
    Repo --> Gen -->|"upload by hand"| Lake --> Model
    DA -->|"DAX over XMLA"| Model
    CS -->|"connected agent"| DA
    Teams --> CS
```

The measures live in the semantic model, once. A report, the data agent and anything else that asks the model get the same definition of "cars sold" and the same permissions.

## What you need

| What | Requirement |
| --- | --- |
| Capacity | A paid F2 or higher. A trial capacity does not run data agents. Create it in an Azure subscription of the same tenant as Copilot Studio |
| License | A Microsoft 365 Copilot license, and a user license for the person who builds the agent in Copilot Studio |
| Power BI | Power BI Pro, Premium Per User or an individual Power BI trial for the person who creates the semantic model. A Free license can create the lakehouse on an F capacity, but not a Power BI item outside My workspace ([licenses](https://learn.microsoft.com/en-us/fabric/enterprise/licenses)) |
| Account | The same account in Fabric and in Copilot Studio |
| Roles | Fabric administrator for the tenant settings, and the right to create a capacity in Azure |
| Tenant settings | Fabric data agent (off by default), Copilot and Azure OpenAI, and the XMLA endpoints |

The cross-geo settings for AI are needed only when the capacity is outside the EU data boundary and the US. A capacity in Sweden Central is inside.

### Cost

An F2 is about 0.36 USD an hour on pay-as-you-go, or about 263 USD a month when it runs all the time. Those are list prices for a US region, read from search results and not from a bill. Check [Azure's price list](https://azure.microsoft.com/pricing/details/microsoft-fabric/) for Sweden Central.

A Fabric capacity does not scale to zero. Pause it in the Azure portal after each session, and you pay for the hours you use. A paused capacity keeps its data and its items. Voltrieve idles at about 80 USD a month today, so an F2 that is left on more than triples that.

## The tables

Eight CSV files in [`data/generated/fabric/`](https://github.com/mklab-se/voltrieve/tree/main/data/generated/fabric) make a small star schema. [`fabric_tables.py`](https://github.com/mklab-se/voltrieve/blob/main/data/generator/src/voltrieve_data/fabric_tables.py) writes them.

| Table | Rows | Holds | Comes from |
| --- | --- | --- | --- |
| `dim_model` | 5 | The cars: segment, platform, battery, range, charging power, list price in SEK and EUR | `data/voltrieve.yaml` |
| `dim_city` | 4 | Stockholm, Göteborg, Malmö, Uppsala | The dealer's cities |
| `dim_part` | 759 | Spare parts: article number, name, category | The parts catalog |
| `bridge_part_model` | 1,096 | Which part fits which car, and whether it fits RWD or AWD only | The parts catalog |
| `fact_car_stock` | 20 | Cars in stock by model and city | The dealer's stock |
| `fact_part_stock` | 3,036 | Pieces in stock by part and city | The dealer's parts stock |
| `dim_date` | 761 | One row a day, December 2024 to December 2026 | A calendar |
| `fact_car_sales` | 2,509 | One row for each car sold: date, model, city, trim, drive, channel, price in SEK | **Made up** |

Voltrieve has no sales history. Its stock is a snapshot and its orders are few. So `fact_car_sales` is made up: two years of sales, December 2024 to November 2026, from a fixed seed, so every run writes the same rows. Each price is the catalog's own price for that trim and drive in Sweden. The channel is `Dealer` or `Runa`.

Two things to know:

- Every sale has the price of the list from 1 November 2026, also the ones from 2024.
- Spare parts have no prices in the catalog. The model can count pieces in stock, but not what they are worth.

Write the files again after a change to the catalog:

```sh
uv run --project data/generator voltrieve-data fabric
```

`voltrieve-data generate` writes them too. The files are not in the manifest, so the search upload never takes them.

## Part 1: capacity, workspace and lakehouse

At the end of this part the eight tables are Delta tables in OneLake.

1. **Turn on the tenant settings first.** In Fabric: the gear, Admin portal, Tenant settings. Enable Fabric data agent, Copilot and Azure OpenAI, and under Integration settings "Allow XMLA endpoints and Analyze in Excel with on-premises datasets". They can take up to an hour to apply, so start here.
2. **Create the capacity.** In the Azure portal, search for Microsoft Fabric and select Create Fabric Capacity. Pick F2 and Sweden Central. The capacity lands in the tenant of the subscription.
3. **Create a workspace** in Fabric, such as `voltrieve-lab`, and pick the F2 as its capacity in the workspace settings.
4. **Create a lakehouse.** In the workspace: New item, Lakehouse, name `voltrieve_lakehouse`.
5. **Upload the files.** Make a folder `voltrieve` under Files and upload the eight CSV files.
6. **Make tables of them.** For each file: the three dots, Load to Tables, New table. Keep the file name as the table name.
7. **Check the column types** in the table view. `order_date` and `date` should be dates, and `price_sek` and the stock columns whole numbers. The relationship between the sales and the calendar needs the same type on both sides.

The city names hold å, ä and ö. The files are UTF-8, so Göteborg and Malmö should read right in the table view.

Sources: [Buy Fabric capacity in Azure](https://learn.microsoft.com/fabric/enterprise/buy-capacity), [CSV file upload to Delta tables](https://learn.microsoft.com/en-us/fabric/data-engineering/get-started-csv-upload), [Pause and resume your capacity](https://learn.microsoft.com/en-us/fabric/enterprise/pause-resume).

## Part 2: the semantic model

1. **Create the model.** In the lakehouse: New semantic model, name `Voltrieve`, select all eight tables, Confirm. It is created in Direct Lake, so it reads the Delta tables without an import.
2. **Create the relationships** below in the model view. All are many to one, with the filter going one way, from the dimension to the facts.
3. **Mark `dim_date` as the date table**, on the column `date`. The measure that compares with last year needs it.
4. **Add the measures** below, and give each one a description in plain words.
5. **Prepare the model for AI**, see below.

| From (many) | Column | To (one) | Column |
| --- | --- | --- | --- |
| `fact_car_sales` | `model_key` | `dim_model` | `model_key` |
| `fact_car_sales` | `city` | `dim_city` | `city` |
| `fact_car_sales` | `order_date` | `dim_date` | `date` |
| `fact_car_stock` | `model_key` | `dim_model` | `model_key` |
| `fact_car_stock` | `city` | `dim_city` | `city` |
| `fact_part_stock` | `article` | `dim_part` | `article` |
| `fact_part_stock` | `city` | `dim_city` | `city` |
| `bridge_part_model` | `article` | `dim_part` | `article` |
| `bridge_part_model` | `model_key` | `dim_model` | `model_key` |

```dax
Cars Sold = COUNTROWS(fact_car_sales)

Revenue SEK = SUM(fact_car_sales[price_sek])

Average Price SEK = DIVIDE([Revenue SEK], [Cars Sold])

Cars Sold Last Year =
CALCULATE([Cars Sold], SAMEPERIODLASTYEAR(dim_date[date]))

Runa Share =
DIVIDE(
    CALCULATE([Cars Sold], KEEPFILTERS(fact_car_sales[channel] = "Runa")),
    [Cars Sold]
)

Cars In Stock = SUM(fact_car_stock[cars_in_stock])

Part Pieces In Stock = SUM(fact_part_stock[pieces_in_stock])

Part Stockouts =
COUNTROWS(FILTER(fact_part_stock, fact_part_stock[pieces_in_stock] = 0))

Parts Fitting = DISTINCTCOUNT(bridge_part_model[article])
```

`Runa Share` keeps a filter on the channel that is already there (`KEEPFILTERS`). Without it, a row for the channel `Dealer` would divide Runa's sales by the dealer's and could show more than 100 percent. With it, that row is blank.

One limit of this simple model: the parts stock cannot be filtered by car model, because the way there goes through the bridge table against the filter. "How many brake parts for the Fjord are in Malmö" needs a measure of its own or a relationship that filters both ways.

### Prep data for AI

Open the model and select Prep data for AI. Microsoft says that the DAX generation uses only the model's metadata and what is set here. Instructions written on the data agent are ignored when it asks a semantic model. Do three things:

- **AI data schema:** select all eight tables. Select the same tables in the data agent later.
- **AI instructions:** paste the text below.
- **Verified answers:** add a few of the test questions once they answer right.

```text
Voltrieve is a made-up Swedish carmaker with five electric car models and four dealer cities.
Count sold cars with [Cars Sold] and revenue with [Revenue SEK]. Revenue is in Swedish kronor.
Sales run from December 2024 to November 2026. Use dim_date for all time filters.
The stock tables are a snapshot with no date. Never filter stock by date.
channel is Dealer or Runa. Runa is the AI assistant that takes orders.
A part "fits" a model when bridge_part_model has a row for it. Use [Parts Fitting] to count.
```

If Prep data for AI is greyed out, answers in Microsoft's forum point at the Copilot tenant settings, a workspace that is not on a Fabric capacity, or no write access to the model. Microsoft also describes a newer way, in preview, to configure the source inside the data agent. It is not tried here.

Sources: [Create a semantic model and build a report](https://learn.microsoft.com/fabric/data-engineering/tutorial-lakehouse-build-report), [Semantic model best practices for data agent](https://learn.microsoft.com/en-us/fabric/data-science/semantic-model-best-practices).

## Part 3: the data agent and Copilot Studio

The data agent knows Voltrieve's numbers. The Copilot Studio agent is the one people talk to, and it hands number questions over.

1. **Create the data agent.** In the workspace: New item, search for Fabric data agent, name `Voltrieve data agent`. Add the semantic model `Voltrieve` as its source, with the same tables as in Prep data for AI.
2. **Try it in Fabric** with the test questions below. Open the DAX behind each answer and compare with the answer key.
3. **Publish it** with the description below. The Copilot Studio agent reads the description to decide when to hand over.
4. **Create the agent in Copilot Studio.** Pick the environment, Create, New agent, name `Voltrieve analyst`, and a short description of its role.
5. **Connect the data agent.** In the agent: Agents, Add, select Microsoft Fabric, create a connection if there is none, select `Voltrieve data agent`, Add agent.
6. **Pick the authentication** on the connected agent: User authentication or Agent author authentication. With User authentication every user needs read access to the data agent and to the model.
7. **Check the orchestration.** Under Settings, generative orchestration should be selected.
8. **Try it in the test pane** with the same questions, and see that it calls the data agent.
9. **Publish to Teams** under Channels, Teams and Microsoft 365 Copilot.
10. **Pause the capacity** in the Azure portal when you are done.

```text
Answers questions about Voltrieve's numbers: cars sold and revenue by model, city, trim, drive,
channel and time (December 2024 to November 2026), cars in stock per dealer city, spare parts in
stock per city and category, and which spare parts fit which car model. Use it for counts, sums,
averages, rankings and comparisons. It does not know product documents, warranty terms or how to
place an order.
```

**A limit to know before you promise anything:** Microsoft says that a Copilot Studio agent with a connected Fabric data agent is not supported in Microsoft 365 Copilot today. The pair is validated for Teams only, and the feature is in preview.

Sources: [Create a Fabric data agent](https://learn.microsoft.com/fabric/data-science/how-to-create-data-agent), [Consume a data agent in Copilot Studio](https://learn.microsoft.com/en-us/fabric/data-science/data-agent-microsoft-copilot-studio), [Fabric data agent tenant settings](https://learn.microsoft.com/fabric/data-science/data-agent-tenant-settings).

## Test questions and the answer key

The answers are counted from the CSV files, outside Fabric, and [a test](https://github.com/mklab-se/voltrieve/blob/main/data/generator/tests/test_fabric_tables.py) holds them. An answer that differs means the model, a measure or the agent's DAX is wrong, not the data. The year 2026 is January to November, where the sales end.

| Question | Answer | What it tries |
| --- | --- | --- |
| How many cars were sold in 2026? | 1,189 | A measure and a year |
| What was the revenue in 2026? | 573,550,000 SEK | A sum and its currency |
| How many cars were sold in 2025? | 1,224 | The year to compare with |
| How many Fjord were sold in Göteborg in the third quarter of 2026? | 15 | Three filters at once, and the letter ö |
| Which model sold the most in 2026? | Spark, 333 | A ranking |
| Which city sold the most cars in 2026? | Stockholm, 495 | A ranking by city |
| What is the average price of a sold Atlas? | 793,634 SEK | An average over all 246 |
| How much of the 2026 sales went through Runa? | 20.8 percent (247 of 1,189) | The measure Runa Share |
| How many Lumen with AWD were sold in November 2026? | 14 | A drive and a month |
| How many cars are in stock in Göteborg? | 15 | The stock table, with no date |
| How many cars are in stock in all? | 50 | A sum over cities |
| How many spare parts fit the Fjord? | 229 | The bridge table |
| How many brake parts are in stock in Stockholm? | 380 pieces | A category from `dim_part` |
| How many of article VP-10007 are in Malmö? | 9 | One row |
| How many spare parts are out of stock in Uppsala? | 257 | The measure Part Stockouts |

Two questions where the right answer is that it cannot be done:

- **What is the stock value of the brake parts?** Parts have no prices, so the agent should say so and not make up a number.
- **How many cars were in stock in March 2025?** The stock is a snapshot with no date.

Ask each question three times: to the data agent in Fabric, in the test pane of Copilot Studio and in Teams. A difference between the three shows where in the chain it goes wrong.

## Not verified

Nothing in this lab has been run. In particular:

- That the steps and the menu names are right in a tenant today. Fabric and Copilot Studio rename things often.
- Which column types Load to Tables gives, above all for the dates.
- That the data agent reaches the answer key. That is what the lab is for.
- Questions in Swedish against a model with English names.
- The price of an F2 in Sweden Central.
- How Runa's three backends would reach the data agent. The lab does not touch Runa.
- Whether the workspace, the lakehouse, the model and the data agent can be created as code, so that `azd up` could make them.

The design and what it leaves open are in [the design](https://github.com/mklab-se/voltrieve/blob/main/docs/superpowers/specs/2026-12-15-fabric-lab-design.md), and the choices in [Decisions](decisions.md#the-fabric-lab).
