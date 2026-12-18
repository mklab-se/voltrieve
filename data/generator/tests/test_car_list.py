import json
from pathlib import Path

from voltrieve_data.car_list import DEFAULT_CAR_LIST, build_car_list
from voltrieve_data.load import load_catalog

ROOT = Path(__file__).parents[3]
CATALOG = load_catalog(ROOT / "data" / "voltrieve.yaml")


def test_every_model_is_listed_with_its_facts():
    cars = {car["model"]: car for car in build_car_list(CATALOG)}
    assert list(cars) == ["spark", "lumen", "ragn", "fjord", "atlas"]
    assert cars["fjord"] == {
        "model": "fjord", "name": "Voltrieve Fjord", "kind": "estate", "tagline": "Room for the whole weekend",
        "range_km": 575, "battery_kwh": 84, "peak_charge_kw": 240, "drive": ["RWD", "AWD"], "boot_l": 640,
        "towing_kg": 2100, "highlights": ["boot of 640 litres", "roof load of 100 kg", "air suspension"],
        "price_from": {"SE": {"amount": 529000, "currency": "SEK"}, "EU": {"amount": 47900, "currency": "EUR"}},
        "source": "voltrieve-fjord-brochure.pdf",
    }  # fmt: skip


def test_a_car_that_cannot_tow_says_nothing_about_towing():
    for model, car in zip(CATALOG.models, build_car_list(CATALOG), strict=True):
        assert ("towing_kg" in car) == (model.towing_kg is not None)


def test_the_file_the_door_reads_is_up_to_date():
    """Run `voltrieve-data models` after a change to the catalog."""
    assert json.loads((ROOT / DEFAULT_CAR_LIST).read_text(encoding="utf-8")) == build_car_list(CATALOG)
