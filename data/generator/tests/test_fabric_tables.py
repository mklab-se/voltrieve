import csv
import io
import json
from pathlib import Path

import pytest

from voltrieve_data.fabric_tables import FOLDER, build_fabric_tables, write_fabric_tables
from voltrieve_data.load import load_catalog

ROOT = Path(__file__).parents[3]
PUBLISHED = ROOT / "data" / "generated" / FOLDER


@pytest.fixture(scope="module")
def catalog():
    return load_catalog(ROOT / "data" / "voltrieve.yaml")


@pytest.fixture(scope="module")
def tables(catalog):
    return {name: [dict(zip(header, row)) for row in rows]
            for name, (header, rows) in build_fabric_tables(catalog).items()}


def _sales(tables, **where):
    return [r for r in tables["fact_car_sales"] if all(r[k] == v for k, v in where.items())]


def test_tables_are_the_same_on_every_run(catalog):
    assert build_fabric_tables(catalog) == build_fabric_tables(catalog)


def test_published_files_are_what_the_generator_writes(catalog, tmp_path):
    written = write_fabric_tables(catalog, tmp_path)
    assert sorted(p.name for p in written) == sorted(p.name for p in PUBLISHED.glob("*.csv"))
    for path in written:
        assert path.read_bytes() == (PUBLISHED / path.name).read_bytes(), path.name


def test_files_are_utf8_with_a_header_row(catalog, tmp_path):
    for path in write_fabric_tables(catalog, tmp_path):
        rows = list(csv.reader(io.StringIO(path.read_text(encoding="utf-8"))))
        assert all(len(row) == len(rows[0]) for row in rows), path.name
        assert all(name == name.lower() and " " not in name for name in rows[0]), path.name


def test_every_key_points_at_a_row(tables):
    models = {r["model_key"] for r in tables["dim_model"]}
    cities = {r["city"] for r in tables["dim_city"]}
    parts = {r["article"] for r in tables["dim_part"]}
    dates = {r["date"] for r in tables["dim_date"]}
    for name in ("fact_car_sales", "fact_car_stock", "bridge_part_model"):
        assert {r["model_key"] for r in tables[name]} <= models, name
    for name in ("fact_car_sales", "fact_car_stock", "fact_part_stock"):
        assert {r["city"] for r in tables[name]} == cities, name
    for name in ("fact_part_stock", "bridge_part_model"):
        assert {r["article"] for r in tables[name]} == parts, name
    assert {r["order_date"] for r in tables["fact_car_sales"]} <= dates


def test_keys_are_unique(tables):
    for name, key in (("dim_model", "model_key"), ("dim_city", "city"), ("dim_part", "article"),
                      ("dim_date", "date"), ("fact_car_sales", "order_number")):
        values = [r[key] for r in tables[name]]
        assert len(values) == len(set(values)), name


def test_stock_tables_match_the_dealer(tables):
    dealer = ROOT / "services" / "dealer" / "app"
    cars = json.loads((dealer / "data.json").read_text(encoding="utf-8"))["stock"]
    parts = json.loads((dealer / "parts-stock.json").read_text(encoding="utf-8"))["stock"]
    assert {(r["model_key"], r["city"]): r["cars_in_stock"] for r in tables["fact_car_stock"]} == {
        (model, city): n for model, by_city in cars.items() for city, n in by_city.items()}
    assert {(r["article"], r["city"]): r["pieces_in_stock"] for r in tables["fact_part_stock"]} == {
        (article, city): n for article, by_city in parts.items() for city, n in by_city.items()}


def test_a_sale_costs_what_the_price_list_says(catalog, tables):
    by_slug = {m.slug: m for m in catalog.models}
    for r in tables["fact_car_sales"]:
        model = by_slug[r["model_key"]]
        assert r["drive"] in model.drive
        assert r["price_sek"] == catalog.trim_price(model, r["trim"], r["drive"], "SE")


def test_sales_cover_two_years(tables):
    months = {r["order_date"][:7] for r in tables["fact_car_sales"]}
    assert len(months) == 24 and min(months) == "2024-12" and max(months) == "2026-11"
    assert {r["channel"] for r in tables["fact_car_sales"]} == {"Dealer", "Runa"}


def test_a_fit_names_one_drive_or_all(tables):
    assert {r["drive"] for r in tables["bridge_part_model"]} == {"All", "RWD", "AWD"}


def test_the_answer_key_in_the_lab(tables):
    """docs/fabric-lab.md prints these figures. Change both together."""
    year = [r for r in tables["fact_car_sales"] if r["order_date"].startswith("2026")]
    assert len(year) == 1189 and sum(r["price_sek"] for r in year) == 573_550_000
    assert sum(r["order_date"].startswith("2025") for r in tables["fact_car_sales"]) == 1224
    assert sum("2026-07-01" <= r["order_date"] <= "2026-09-30"
               for r in _sales(tables, model_key="fjord", city="Göteborg")) == 15
    assert sum(r["model_key"] == "spark" for r in year) == 333
    assert sum(r["city"] == "Stockholm" for r in year) == 495
    atlas = _sales(tables, model_key="atlas")
    assert len(atlas) == 246 and round(sum(r["price_sek"] for r in atlas) / len(atlas)) == 793_634
    assert sum(r["channel"] == "Runa" for r in year) == 247
    assert sum(r["order_date"].startswith("2026-11") for r in _sales(tables, model_key="lumen", drive="AWD")) == 14
    assert sum(r["cars_in_stock"] for r in tables["fact_car_stock"]) == 50
    assert sum(r["cars_in_stock"] for r in tables["fact_car_stock"] if r["city"] == "Göteborg") == 15
    assert sum(r["model_key"] == "fjord" for r in tables["bridge_part_model"]) == 229
    brakes = {r["article"] for r in tables["dim_part"] if r["category"] == "Brakes"}
    assert sum(r["pieces_in_stock"] for r in tables["fact_part_stock"]
               if r["city"] == "Stockholm" and r["article"] in brakes) == 380
    assert [r["pieces_in_stock"] for r in tables["fact_part_stock"]
            if r["article"] == "VP-10007" and r["city"] == "Malmö"] == [9]
    assert sum(r["pieces_in_stock"] == 0 for r in tables["fact_part_stock"] if r["city"] == "Uppsala") == 257
