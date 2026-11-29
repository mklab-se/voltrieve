"""The steps of a turn, as the flow map sees them: names from our own lists and numbers, never text.

A step is a trace event that the turn already logs. Only the fields below leave, and a name that
Voltrieve does not define itself (a client can declare any tool) leaves as "other".
"""

from voltrieve_agent.knowledge import KNOWLEDGE_BASE_NAME, PARTS_KNOWLEDGE_BASE_NAME

from app.backends import BACKEND_FACTORIES
from app.backends.prompt import AGENT_TOOL_NAMES

STEP_FIELDS = ("step", "component", "elapsed_ms", "tool", "tools", "knowledge_base", "server", "backend",
               "duration_ms")
NAMED_FIELDS = ("tool", "knowledge_base", "server")
OTHER = "other"

# The server tools, as build_server_tools in agent_core/src/voltrieve_agent/server_tools.py names them.
SERVER_TOOL_NAMES = frozenset({
    "search_voltrieve_docs", "search_spare_parts", "check_stock", "check_part_stock", "get_prices", "book_test_drive",
    "prepare_car_order", "place_car_order", "get_current_date", "get_curated_answer",
})
KNOWN_TOOLS = (SERVER_TOOL_NAMES | frozenset().union(*AGENT_TOOL_NAMES.values())
               | {KNOWLEDGE_BASE_NAME, PARTS_KNOWLEDGE_BASE_NAME})
BACKENDS = frozenset(BACKEND_FACTORIES)


def _name(value: object) -> str:
    return value if isinstance(value, str) and value in KNOWN_TOOLS else OTHER


def step_entry(turn_id: str, data: dict) -> dict:
    """The step as the feed sends it, without its sequence number and time."""
    entry: dict = {"turn_id": turn_id}
    for field in STEP_FIELDS:
        if field not in data:
            continue
        value = data[field]
        if field in NAMED_FIELDS:
            value = _name(value)
        elif field == "tools":
            value = [_name(v) for v in value] if isinstance(value, list) else []
        elif field == "backend":
            value = value if value in BACKENDS else OTHER
        elif field in ("step", "component"):
            value = str(value)[:40]
        elif not isinstance(value, int | float) or isinstance(value, bool):
            continue
        entry[field] = value
    return entry
