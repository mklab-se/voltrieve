import argparse
from pathlib import Path

from voltrieve_data.car_images import contact_sheet, generate_images, load_identities
from voltrieve_data.car_list import DEFAULT_CAR_LIST, write_car_list
from voltrieve_data.fabric_tables import write_fabric_tables
from voltrieve_data.generate import generate_all
from voltrieve_data.load import load_catalog
from voltrieve_data.parts_stock import DEFAULT_PARTS_STOCK


def main() -> None:
    parser = argparse.ArgumentParser(prog="voltrieve-data")
    sub = parser.add_subparsers(dest="command", required=True)
    gen = sub.add_parser("generate", help="Generate the Voltrieve document corpus")
    gen.add_argument("--catalog", type=Path, default=Path("data/voltrieve.yaml"))
    gen.add_argument("--out", type=Path, default=Path("data/generated"))
    gen.add_argument("--parts-stock", type=Path, default=DEFAULT_PARTS_STOCK,
                     help="where the dealer service reads its parts stock")
    img = sub.add_parser("images", help="Generate missing car images with ailloy (existing files are kept)")
    img.add_argument("--shots", default="master_front,master_rear",
                     help='comma-separated shots, or "all" for every shot including color and wheel variants')
    img.add_argument("--catalog", type=Path, default=Path("data/voltrieve.yaml"))
    img.add_argument("--only", default="", help="comma-separated car slugs")
    img.add_argument("--out", type=Path, default=Path("data/design/images"))
    fab = sub.add_parser("fabric", help="Write the tables of the Microsoft Fabric lab as CSV (no browser needed)")
    fab.add_argument("--catalog", type=Path, default=Path("data/voltrieve.yaml"))
    fab.add_argument("--out", type=Path, default=Path("data/generated"))
    cars = sub.add_parser("models", help="Write the short list of cars that the customer door's car_models tool gives")
    cars.add_argument("--catalog", type=Path, default=Path("data/voltrieve.yaml"))
    cars.add_argument("--out", type=Path, default=DEFAULT_CAR_LIST)
    args = parser.parse_args()

    if args.command == "generate":
        docs = generate_all(args.catalog, args.out, parts_stock_path=args.parts_stock)
        print(f"Generated {len(docs)} documents in {args.out}")
    elif args.command == "models":
        print(f"Wrote {write_car_list(load_catalog(args.catalog), args.out)}")
    elif args.command == "fabric":
        paths = write_fabric_tables(load_catalog(args.catalog), args.out)
        print(f"Wrote {len(paths)} tables in {paths[0].parent}")
    elif args.command == "images":
        cars = load_identities(catalog=load_catalog(args.catalog))
        if args.only:
            cars = {slug: cars[slug] for slug in args.only.split(",")}
        shots = None if args.shots == "all" else args.shots.split(",")
        created = generate_images(cars, shots, args.out)
        sheets = [contact_sheet(slug, args.out) for slug in cars]
        print(f"Generated {len(created)} images; contact sheets: {', '.join(map(str, sheets))}")


if __name__ == "__main__":
    main()
