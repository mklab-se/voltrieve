"""The cars as a short list of facts, for the customer door's car_models tool.

The same catalog that the documents are written from, so the list and the documents cannot disagree.
"""

import json
from pathlib import Path

from voltrieve_data.model import CarModel, Catalog

DEFAULT_CAR_LIST = Path("api/app/doors/models.json")


def car_facts(model: CarModel, currencies: dict[str, str]) -> dict:
    facts = {
        "model": model.slug,
        "name": model.name,
        "kind": model.segment,
        "tagline": model.tagline,
        "range_km": model.range_km,
        "battery_kwh": model.battery_kwh,
        "peak_charge_kw": model.peak_charge_kw,
        "drive": model.drive,
        "boot_l": model.dimensions.boot_l,
        "towing_kg": model.towing_kg,
        "highlights": model.highlights,
        "price_from": {market: {"amount": price, "currency": currencies[market]} for market, price in model.price.items()},
        "source": f"voltrieve-{model.slug}-brochure.pdf",
    }
    return {key: value for key, value in facts.items() if value is not None}


def build_car_list(catalog: Catalog) -> list[dict]:
    currencies = {market.code: market.currency for market in catalog.markets}
    return [car_facts(model, currencies) for model in catalog.models]


def write_car_list(catalog: Catalog, path: Path = DEFAULT_CAR_LIST) -> Path:
    path.write_text(json.dumps(build_car_list(catalog), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return path
