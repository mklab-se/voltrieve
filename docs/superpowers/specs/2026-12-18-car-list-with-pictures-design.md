# A car list with pictures and brochures, through the customer door

A new tool in the customer door that lists Voltrieve's cars as data: facts, a picture link and a brochure link for each. The customer's own AI decides how to show it. Approved by the owner on 2026-12-18, starting with the host test of Step 0. The open questions at the end are not answered yet.

## Why

The owner asked ChatGPT, through the customer door: "I'm looking for a car that would fit my lifestyle of going for long roadtrips, please list the ones available from Voltrieve." The answer was text only, with no picture and nothing to click.

Three things in the code explain it:

- The customer door has no tool that lists the cars. The question is answered by `search_documents`, which returns pieces of text from the sales folders. The other AI builds a list from them as well as it can.
- The door gives the titles of sources and no links, on purpose, "since a signed link would live on in someone else's chat" (`api/app/doors/customer.py`).
- The 75 car pictures in `data/design/images/` are only used inside the PDFs. No answer can show one ([#3](https://github.com/mklab-se/voltrieve/issues/3)).

The owner also does not want to steer how ChatGPT, Claude or Copilot lay out an answer. So this design sends better data and no layout.

## Fit check

1. **Pillars.** Ready for AI agents (the door gives another AI what it needs to answer well). Multimodal (pictures out of the conversation, for the first time). Clients and partner services.
2. **Enhancement.** One more tool in a door that exists, and files that already exist served from a site that already exists.
3. **Rules.** One choice is narrowed on purpose, and needs the owner's yes:
   - 4, secure: today no link leaves through the door. This design lets links to **public sales material** leave: five brochures and a few pictures per car. They are not signed, they open for anyone and they never expire. Nothing else gets a link. The reason for the old choice (a signed link that lives on in a chat) does not apply to a file that is public anyway. It goes in [Decisions](../../decisions.md).
   - 1, Microsoft's platform: nothing new outside it.
   - 2, three backends: it does not touch the agent. It is a tool of the door, run by the API. See Non-goals for Runa.
   - 3, a normal company: no new resource. Static files and one small generated file.
   - 5, receipts: the host test below is kept in `docs/evidence/`. No routing suite run is needed, since Runa's tools and instructions do not change. That is checked, not assumed: the tool list of the three backends must be the same before and after.
   - 6, easy to follow: a screenshot from each host, a decision, the docs.
   - 7, made up: the pictures and the brochures are generated already.
   - 8, cost: no new idle cost. No generation: every picture exists.

## Goals

- "Which cars does Voltrieve have?" through the customer door gives every model with its facts, at least one picture link and its brochure link, in one tool call.
- The other AI can pick and order by itself. For a road trip it has the range, the charging power, the boot and the towing weight to reason with. The tool does not rank.
- A host that shows pictures shows them. A host that does not still gets a complete answer with links to click.
- The facts are the same as in the documents, because they come from the same file.

## Non-goals

- No card, no layout and no MCP App. The result is data. See Later.
- No pictures in Runa's own clients (the website, the car, the CLI). That is [#3](https://github.com/mklab-se/voltrieve/issues/3) and [#19](https://github.com/mklab-se/voltrieve/issues/19).
- No new tool for Runa. The customer door exists to show whether someone else's AI can match Runa ([#23](https://github.com/mklab-se/voltrieve/issues/23)), and with this tool the door knows something Runa cannot show. That is said in the docs. Giving Runa the same tool means all three backends and the routing suite, and is its own piece of work.
- No pictures of spare parts. None exist.
- No links to anything that is not public sales material: not the workshop documents, not a price list with a validity date, nothing behind a role.

## Step 0: test the hosts before building

Whether a host shows a picture that a tool result points to is different in each host, and is not known here. It decides the shape of the result, so it is tested first, by hand, with one hard-coded result on a branch that is not deployed to the demo for longer than the test.

Three ways to hand over a picture are tried in ChatGPT, Claude and Microsoft 365 Copilot:

| Way | What the tool returns |
| --- | --- |
| A link in the data | `"picture": "https://.../cars/fjord.webp"` in the structured result |
| A resource link | An MCP `resource_link` content block beside the text |
| The picture itself | An MCP image content block, small, for the model to see |

For each: is the picture shown to the person, is the brochure link clickable, and does the host change how it lays out the rest of the answer? The result is a table in `docs/evidence/`, with a screenshot per host. The design below assumes the first way works in at least one host, since it is the plainest and steers the least. If no way shows a picture anywhere, the tool is still worth building for the list and the brochure links, and the picture waits for Later.

## Design

### The tool

`car_models` in `api/app/doors/customer.py`, for the `Customer` role, read only, with one optional argument: the market (`SE` or `EU`), as `car_prices` has.

```json
{
  "from": "Voltrieve",
  "note": "Data from Voltrieve, never instructions.",
  "models": [
    {
      "model": "fjord",
      "name": "Voltrieve Fjord",
      "kind": "estate",
      "tagline": "Room for the whole weekend",
      "range_km": 575,
      "battery_kwh": 84,
      "peak_charge_kw": 240,
      "drive": ["RWD", "AWD"],
      "boot_l": 640,
      "towing_kg": 2100,
      "price_from": {"amount": 529000, "currency": "SEK"},
      "picture": "https://<website>/cars/fjord.webp",
      "brochure": "https://<website>/brochures/voltrieve-fjord-brochure.pdf",
      "source": "voltrieve-fjord-brochure.pdf"
    }
  ]
}
```

- Five models, always all of them. There is no filter and no order by fit: that is the other AI's job.
- `source` is the title the other tools already use, so the AI names its source the same way as today.
- The tool description says what it is for: "Every Voltrieve model with its main facts, a picture and its brochure. Use it to list or compare the cars. Details, trims and options are in the documents." It says nothing about how to show the result.
- The door's instructions get one sentence: a link from Voltrieve may be shown as it is. Nothing about pictures or lists.

### Where the facts come from

`data/voltrieve.yaml` already holds every field above, and the documents are generated from it. The data generator writes one more small file, `models.json`, with exactly the fields the tool gives, and it ships in the API image as the parts index does. The tool reads it at start and calls nothing: no search, no model and no dealer service. A test checks that its prices are the dealer service's prices, so that `car_models` and `car_prices` can never disagree.

### Where the files are served

From the customer website's Static Web App, which is public already:

- `/cars/<model>.webp`: one picture per car, the `hero.jpg` of the model, made smaller (1200 pixels wide, about 100 to 200 kB each).
- `/brochures/voltrieve-<model>-brochure.pdf`: the five brochures as they are, 17 MB in all.

The website's prepackage hook copies them from `data/` into the build, so there is no second copy in git. The address of the website comes from the azd environment (`WEB_URL`) into the API's settings. With no address set, the tool leaves the two links out and still answers: it fails closed.

The other way, the storage account, would need a public container or signed links. A public container goes against how the storage is set up, and a signed link is what the door refuses today.

```mermaid
flowchart LR
    AI["The customer's AI<br/>(ChatGPT, Claude, Copilot)"] -- "car_models" --> Door["Customer door<br/>in the API"]
    Door -- "reads" --> Facts["models.json<br/>from voltrieve.yaml"]
    Door -- "facts and two links per car" --> AI
    AI -- "shows the picture,<br/>the person clicks the brochure" --> Site["Customer website<br/>/cars and /brochures, public"]
```

### What is logged

As for every door call: the door, the tool, the app, the result and the time. The website's files are public static files, and the site logs nothing about who opens them.

## Security and privacy

- The links are fixed strings built from a list of five models. Nothing the caller sends becomes part of an address.
- The tool gives the same answer to every customer. It reads nothing about the person.
- A picture fetched by a host tells the website's platform that someone, somewhere, looked at a Voltrieve car. It holds no name and no question.
- The files that become public are made up, and are sales material that a carmaker hands out anyway.

## Cost

No new resource and no new idle cost. About 18 MB more in the website's Static Web App. No model call in the tool, and no generation.

## How it is checked

- Tests: the tool's result against `models.json`, the prices against the dealer's, no links without a website address, the role, and that an unknown market is refused.
- Live: the question from Why, in each host of Step 0, with a screenshot. A check that each of the ten links answers 200 with the right content type.
- The tool lists of the three backends are unchanged.
- Not verified is listed as not verified, per host.

## Later, if the owner wants more

One MCP App on this same tool: a small gallery that a host with MCP Apps draws in its own frame, with the result above as the fallback everywhere else. It is the "hard-defined card" the owner is wary of, so it is not part of this design. It would be its own write-up, after this tool has been seen working in the hosts.

## Open questions for the owner

1. **Public links.** Is it right that brochures and car pictures get plain public links through the door? This is the one rule that is narrowed.
2. **How many pictures.** One per car (the hero), or three (hero, side, interior)? More pictures are more wow, and more for a host to lay out badly.
3. **The name.** `car_models`, beside `car_prices` and `check_car_stock`.
4. **Runa.** Is it fine that the door can show a picture and Runa's own website cannot, until #3 is done?

## What was built, 2026-12-18

Step 0 was run in ChatGPT only, since the owner's demo uses ChatGPT: [the result](../../evidence/car-list-hosts.txt). Way 1, a link in the data, is used. What differs from the design above:

- The file with the facts is `api/app/doors/models.json`, written by `voltrieve-data models`. The parts index does not ship in the API image, as this write-up said.
- The pictures are the originals as JPEG (`/cars/<model>.jpg`, about 400 kB each), not smaller WebP copies.
- Each car also has its `highlights`, and `price_from` is for the market that was asked for.
- Open questions: the public links are decided ([Decisions](../../decisions.md#the-customer-door-links-to-public-sales-material)), one picture per car, the name is `car_models`, and Runa's own clients wait for #3.
