"""Tables for the Microsoft Fabric lab: a small star schema, written as CSV.

Seven tables come from what the repository already holds: the catalog, the parts and the
dealer's stock. The eighth, fact_car_sales, is made up here, because Voltrieve has no sales
history. It comes from a fixed seed, so every run writes the same rows.
"""

import csv
import json
import random
from datetime import date, timedelta
from pathlib import Path

from voltrieve_data.model import CarModel, Catalog
from voltrieve_data.parts import Part, build_parts
from voltrieve_data.parts_stock import DEALER_DIR, build_parts_stock, dealer_cities

FOLDER = "fabric"
SEED = 20261215
FIRST_MONTH = date(2024, 12, 1)  # sales run for 24 months, to the end of November 2026
MONTHS = 24
CALENDAR_END = date(2026, 12, 31)
CARS_A_MONTH = 90  # before the season, the growth and the noise
GROWTH_A_MONTH = 0.012
MODEL_WEIGHTS = {"spark": 30, "lumen": 26, "ragn": 18, "fjord": 16, "atlas": 10}
CITY_WEIGHTS = {"Stockholm": 40, "Göteborg": 28, "Malmö": 20, "Uppsala": 12}
TRIM_WEIGHTS = {"Pure": 45, "Plus": 35, "Prime": 20}
DRIVE_WEIGHTS = {"RWD": 55, "AWD": 45}  # where a model has both
CHANNEL_WEIGHTS = {"Dealer": 80, "Runa": 20}
SEASON = {1: 0.8, 2: 0.85, 3: 1.15, 4: 1.05, 5: 1.1, 6: 1.2, 7: 0.7, 8: 0.9, 9: 1.15, 10: 1.05, 11: 1.0, 12: 1.1}
MONTH_NAMES = ("January", "February", "March", "April", "May", "June", "July", "August", "September",
               "October", "November", "December")
CATEGORIES = {
    "voltrieve-parts-body-glass-lighting.md": "Body, glass and lighting",
    "voltrieve-parts-brakes.md": "Brakes",
    "voltrieve-parts-electrical-charging.md": "Electrical and charging",
    "voltrieve-parts-interior.md": "Interior",
    "voltrieve-parts-service-items.md": "Service items",
    "voltrieve-parts-suspension-steering.md": "Suspension and steering",
    "voltrieve-parts-wheels-tyres.md": "Wheels and tyres",
}

Table = tuple[list[str], list[list]]


def _pick(rng: random.Random, weights: dict[str, int]) -> str:
    return rng.choices(list(weights), list(weights.values()))[0]


def _models(catalog: Catalog) -> Table:
    header = ["model_key", "model_name", "segment", "platform", "voltage", "battery_kwh", "range_km",
              "peak_charge_kw", "towing_kg", "has_awd", "base_price_sek", "base_price_eur"]
    return header, [[m.slug, m.name, m.segment, m.platform, m.voltage, m.battery_kwh, m.range_km,
                     m.peak_charge_kw, m.towing_kg or 0, "AWD" in m.drive, m.price["SE"], m.price["EU"]]
                    for m in catalog.models]


def _fit_drive(catalog: Catalog, slug: str, name: str) -> str:
    """ "Voltrieve Lumen RWD" fits one drive only, "Voltrieve Lumen" fits every drive."""
    model = next(m for m in catalog.models if m.slug == slug)
    return name.removeprefix(model.name).strip() or "All"


def _parts(catalog: Catalog, parts: list[Part]) -> tuple[Table, Table]:
    part_rows = [[p.article, p.name, CATEGORIES[p.document], len(p.fits)] for p in parts]
    fit_rows = [[p.article, f.slug, _fit_drive(catalog, f.slug, f.name)] for p in parts for f in p.fits]
    return ((["article", "part_name", "category", "fits_model_count"], part_rows),
            (["article", "model_key", "drive"], fit_rows))


def _car_stock(cities: list[str]) -> Table:
    stock = json.loads((DEALER_DIR / "data.json").read_text(encoding="utf-8"))["stock"]
    return ["model_key", "city", "cars_in_stock"], [[m, c, by_city[c]] for m, by_city in stock.items() for c in cities]


def _part_stock(catalog: Catalog, parts: list[Part], cities: list[str]) -> Table:
    stock = build_parts_stock(catalog, parts, cities)["stock"]
    return (["article", "city", "pieces_in_stock"],
            [[article, c, by_city[c]] for article, by_city in stock.items() for c in cities])


def _month(index: int) -> tuple[int, int]:
    months = FIRST_MONTH.month - 1 + index
    return FIRST_MONTH.year + months // 12, months % 12 + 1


def _sales(catalog: Catalog) -> Table:
    """Made up. The price is the catalog's own, for Sweden, at today's price list."""
    rng = random.Random(SEED)
    by_slug: dict[str, CarModel] = {m.slug: m for m in catalog.models}
    rows = []
    for index in range(MONTHS):
        year, month = _month(index)
        next_year, next_month = _month(index + 1)
        days = (date(next_year, next_month, 1) - date(year, month, 1)).days
        count = round(CARS_A_MONTH * SEASON[month] * (1 + GROWTH_A_MONTH * index) * rng.uniform(0.9, 1.1))
        for _ in range(count):
            model = by_slug[_pick(rng, MODEL_WEIGHTS)]
            city = _pick(rng, CITY_WEIGHTS)
            trim = _pick(rng, TRIM_WEIGHTS)
            drive = model.drive[0] if len(model.drive) == 1 else _pick(rng, DRIVE_WEIGHTS)
            channel = _pick(rng, CHANNEL_WEIGHTS)
            day = date(year, month, rng.randint(1, days))
            rows.append([day.isoformat(), model.slug, city, trim, drive, channel,
                         catalog.trim_price(model, trim, drive, "SE")])
    rows.sort()
    header = ["order_number", "order_date", "model_key", "city", "trim", "drive", "channel", "price_sek"]
    return header, [[1001 + i, *row] for i, row in enumerate(rows)]


def _dates() -> Table:
    rows, day = [], FIRST_MONTH
    while day <= CALENDAR_END:
        quarter = (day.month - 1) // 3 + 1
        rows.append([day.isoformat(), day.year, quarter, f"{day.year} Q{quarter}", day.month,
                     MONTH_NAMES[day.month - 1], f"{day.year}-{day.month:02d}"])
        day += timedelta(days=1)
    return ["date", "year", "quarter", "year_quarter", "month", "month_name", "year_month"], rows


def build_fabric_tables(catalog: Catalog) -> dict[str, Table]:
    parts, cities = build_parts(catalog), dealer_cities()
    dim_part, bridge = _parts(catalog, parts)
    return {
        "dim_model": _models(catalog),
        "dim_city": (["city"], [[c] for c in cities]),
        "dim_part": dim_part,
        "dim_date": _dates(),
        "bridge_part_model": bridge,
        "fact_car_stock": _car_stock(cities),
        "fact_part_stock": _part_stock(catalog, parts, cities),
        "fact_car_sales": _sales(catalog),
    }


def write_fabric_tables(catalog: Catalog, out_dir: Path) -> list[Path]:
    """Not in the manifest, so the search upload never takes these files."""
    folder = out_dir / FOLDER
    folder.mkdir(parents=True, exist_ok=True)
    paths = []
    for name, (header, rows) in build_fabric_tables(catalog).items():
        path = folder / f"{name}.csv"
        with path.open("w", newline="", encoding="utf-8") as handle:
            writer = csv.writer(handle, lineterminator="\n")
            writer.writerow(header)
            writer.writerows(rows)
        paths.append(path)
    return paths
