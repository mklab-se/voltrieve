"""The steps of a turn on the live feed: names from our own lists, never text."""

from app.flow import KNOWN_TOOLS, step_entry
from app.insights import LiveFeed


def test_a_step_keeps_only_the_allowed_fields():
    data = {"step": "server_tool_called", "component": "tools", "detail": "MARK-1", "tool": "search_voltrieve_docs",
            "arguments": {"q": "MARK-2"}, "sub_queries": ["MARK-3"], "references": ["MARK-4"],
            "output_preview": "MARK-5", "elapsed_ms": 12.5, "iteration": 1}
    assert step_entry("t1", data) == {"turn_id": "t1", "step": "server_tool_called", "component": "tools",
                                      "tool": "search_voltrieve_docs", "elapsed_ms": 12.5}


def test_a_tool_name_we_do_not_define_is_other():
    entry = step_entry("t1", {"step": "client_tool_requested", "component": "tools", "tool": "steal_wallet",
                              "tools": ["honk", "steal_wallet"]})
    assert entry["tool"] == "other" and entry["tools"] == ["honk", "other"]


def test_a_knowledge_base_or_server_we_do_not_define_is_other():
    entry = step_entry("t1", {"step": "mcp_tool_called", "component": "model", "server": "evil",
                              "knowledge_base": "MARK-6"})
    assert entry["server"] == "other" and entry["knowledge_base"] == "other"


def test_known_tools_cover_the_agents():
    from app.backends.prompt import AGENT_TOOL_NAMES

    assert frozenset().union(*AGENT_TOOL_NAMES.values()) <= KNOWN_TOOLS
    assert {"search_voltrieve_docs", "get_prices", "place_car_order", "voltrieve-kb"} <= KNOWN_TOOLS


def test_known_tools_match_the_server_tools():
    from voltrieve_agent.server_tools import build_server_tools

    names = {tool.name for tool in build_server_tools(None, None)}
    assert names <= KNOWN_TOOLS


def test_steps_reach_subscribers_with_a_shared_sequence():
    feed = LiveFeed(clock=lambda: 100.0)
    queue = feed.subscribe(False)
    feed.publish({"turn_id": "t1", "kind": "message", "client": "car", "outcome": "running"})
    feed.publish_step("t1", {"step": "model_called", "component": "model", "elapsed_ms": 3})
    (k1, e1), (k2, e2) = queue.get_nowait(), queue.get_nowait()
    assert (k1, k2) == ("turn", "step") and e2["seq"] == e1["seq"] + 1 and e2["at"] == 100.0


def test_door_calls_share_the_sequence():
    feed = LiveFeed()
    queue = feed.subscribe(False)
    feed.publish_step("t1", {"step": "model_called", "component": "model"})
    feed.publish_door("car", "honk", "ChatGPT", "done", 40)
    (_, step), (_, door) = queue.get_nowait(), queue.get_nowait()
    assert door["seq"] == step["seq"] + 1


def test_steps_are_dropped_before_turns_for_a_slow_dashboard():
    feed = LiveFeed()
    queue = feed.subscribe(False)
    for _ in range(160):
        feed.publish_step("t1", {"step": "model_called", "component": "model"})
    assert queue.qsize() == 150
    feed.publish({"turn_id": "t2", "kind": "message", "outcome": "running"})
    assert queue.qsize() == 151


def test_steps_are_not_kept_for_later_dashboards():
    feed = LiveFeed()
    feed.publish_step("t1", {"step": "model_called", "component": "model"})
    assert feed.recent(False) == [] and feed.recent_doors() == []


def _drain(queue) -> list[tuple[str, dict]]:
    items = []
    while not queue.empty():
        items.append(queue.get_nowait())
    return items


async def test_a_turn_sends_its_steps_in_order(app, client, auth, backend):
    from conftest import answer

    queue = app.state.turns.feed.subscribe(False)
    backend.script.append(answer())
    r = await client.post("/chat", json={"message": "hi"}, headers=auth)
    assert r.status_code == 200
    items = _drain(queue)
    kinds = [k for k, _ in items]
    assert kinds[0] == "turn" and kinds[-1] == "turn" and "step" in kinds
    steps = [e for k, e in items if k == "step"]
    turn_id = items[0][1]["turn_id"]
    assert all(s["turn_id"] == turn_id for s in steps)
    assert [s["step"] for s in steps if s["step"] in ("backend_selected", "model_called")] == [
        "backend_selected", "model_called"]
    seqs = [e["seq"] for _, e in items]
    assert seqs == sorted(seqs) and len(set(seqs)) == len(seqs)


async def test_an_expired_turn_sends_no_steps(app, client, auth):
    queue = app.state.turns.feed.subscribe(False)
    r = await client.post(
        "/chat/tool-results", headers=auth,
        json={"conversation_id": "conv_1", "turn_id": "nope", "results": [{"call_id": "a", "output": "x"}]},
    )
    assert r.status_code == 200
    assert [k for k, _ in _drain(queue) if k == "step"] == []


async def test_a_marker_in_any_trace_field_reaches_no_dashboard(app, client, auth, backend):
    from voltrieve_agent.events import AgentEvent, trace
    from voltrieve_agent.loop import TurnOutcome

    async def run(ctx, emit):
        await emit(trace("server_tool_called", "tools", "MARK-9", tool="search_voltrieve_docs",
                         arguments={"q": "MARK-9"}))
        await emit(trace("knowledge_base_retrieved", "search", "MARK-9", knowledge_base="voltrieve-kb",
                         sub_queries=["MARK-9"], references=["MARK-9"]))
        await emit(AgentEvent("delta", {"text": "answer"}))
        return TurnOutcome("done", [], {"total_tokens": 5})

    hidden, shown = app.state.turns.feed.subscribe(False), app.state.turns.feed.subscribe(True)
    backend.script.append(run)
    await client.post("/chat", json={"message": "hello"}, headers=auth)
    for queue in (hidden, shown):
        items = _drain(queue)
        assert any(k == "step" for k, _ in items)
        assert "MARK-9" not in str(items)


async def test_a_step_that_fails_never_harms_the_turn(app, client, auth, backend, monkeypatch):
    from conftest import answer

    def broken(turn_id, data):
        raise RuntimeError("the flow map broke")

    monkeypatch.setattr(app.state.turns.feed, "publish_step", broken)
    backend.script.append(answer("Still here"))
    r = await client.post("/chat", json={"message": "hi"}, headers=auth)
    assert '"Still here"' in r.text and "event: done" in r.text
