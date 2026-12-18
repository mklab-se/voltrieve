import { describe, expect, it, vi } from "vitest";
import { dealerEntry, streamDealer } from "./dealer";

const AT = "2026-11-29T10:00:00+00:00";

describe("dealerEntry", () => {
  it("keeps the kind and where it came from, and nothing else", () => {
    const raw = { id: 3, at: AT, kind: "stock_changed", who: "Ann Berg", client: "Copilot Studio", city: "Stockholm",
      model: "spark", number: null, result: "5", correlation_id: "c1" };
    const entry = dealerEntry(raw);
    expect(entry).toEqual({ kind: "stock_changed", source: "door", at: Date.parse(AT) });
    expect(Object.keys(entry!).sort()).toEqual(["at", "kind", "source"]);
  });

  it("knows Runa's calls through the API", () => {
    expect(dealerEntry({ at: AT, kind: "prices", who: "Runa", client: null })?.source).toBe("api");
    expect(dealerEntry({ at: AT, kind: "order", who: "Runa", client: "web" })?.source).toBe("api");
  });

  it("knows the staff page", () => {
    expect(dealerEntry({ at: AT, kind: "delivered", who: "Ann Berg", client: null })?.source).toBe("staff");
  });

  it("ignores what is not an entry", () => {
    for (const junk of [null, "x", 3, {}, { kind: 4, at: AT }, { kind: "stock" }]) expect(dealerEntry(junk)).toBeNull();
  });
});

describe("streamDealer", () => {
  it("yields the log entries and asks with the token", async () => {
    const body = `: open\n\nevent: log\ndata: ${JSON.stringify({ at: AT, kind: "stock", who: "Runa", client: null })}\n\n`
      + "event: changed\ndata: {}\n\n";
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(body, { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const got = [];
    for await (const e of streamDealer("https://dealer/", "tok", new AbortController().signal)) got.push(e);
    vi.unstubAllGlobals();
    expect(got).toEqual([{ kind: "stock", source: "api", at: Date.parse(AT) }]);
    expect(fetch.mock.calls[0][0]).toBe("https://dealer/staff/events");
    expect((fetch.mock.calls[0][1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer tok" });
  });

  it("remembers the last id it saw, and asks for what came after it the next time", async () => {
    const log = (id: number) => `event: log\ndata: ${JSON.stringify({ id, at: AT, kind: "stock", who: "Runa", client: null })}\n\n`;
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(log(7) + log(8), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const place: { after?: number } = {};
    for (let i = 0; i < 2; i++) for await (const _ of streamDealer("https://dealer", "tok", new AbortController().signal, place)) { /* */ }
    vi.unstubAllGlobals();
    expect(place.after).toBe(8);
    expect(fetch.mock.calls.map((c) => c[0])).toEqual(["https://dealer/staff/events", "https://dealer/staff/events?after=8"]);
  });

  it("throws on a refusal", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 403 }));
    const run = async () => { for await (const _ of streamDealer("https://d", "t", new AbortController().signal)) { /* */ } };
    await expect(run()).rejects.toThrow("403");
    vi.unstubAllGlobals();
  });
});
