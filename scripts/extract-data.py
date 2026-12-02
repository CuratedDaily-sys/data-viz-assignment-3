#!/usr/bin/env python3
"""Normalize the factual data published in the assignment's reference chart."""

import argparse
from collections import Counter, defaultdict
from itertools import combinations
import json
from pathlib import Path
import re
import unicodedata
from urllib.request import urlopen


SOURCE_URL = "https://ddf-constellation.vercel.app/"
DATA_PATH = Path(__file__).resolve().parents[1] / "data.json"

# Keys follow the public chart's order. Labels and amount descriptions are for this site.
PROGRAM_DETAILS = {
    "Humanity AI": ("Humanity AI", "Five-year coalition commitment."),
    "Artists Make Technology": ("Artists Make Technology", "Three-year initiative goal. The launch announcement reported $6.5M committed."),
    "DDF and Ford technology grants": ("DDF–Ford tech grants", "Five-year commitment exceeding $4 million."),
    "Mosaic Network and Fund": ("Mosaic Network", "First grant round in 2020."),
    "Artist Relief": ("Artist Relief", "Launch funding split between a $5M Mellon seed grant and $5M from 23 other foundations."),
    "MAP Fund regranting (DDF + Mellon, since 2008)": ("MAP Fund regranting", "Cumulative DDF and Mellon regranting, starting in 2008."),
    "National Dance Project (reported 2025)": ("National Dance Project", None),
    "Tribal Nations Conservation Pledge": ("Tribal Conservation Pledge", "Five-year pledge from participating funders. DDF committed about $32M."),
    "Catalyst Fund": ("Catalyst Fund", "Fund total reported with the 2019 grants."),
    "OPT-In for Families": ("OPT-In for Families", "Total for the three-year initiative."),
    "Think of Us, Audacious Project": ("Think of Us", "The Audacious Project award reported for 2023."),
    "Collective to Strengthen Pathways for Health Research": ("Health Research Pathways", None),
    "COVID-19 Fund to Retain Clinical Scientists": ("COVID-19 Clinician Fund", "First grant round, covering 22 medical schools."),
}

PROGRAM_SOURCES = {
    "DDF and Ford technology grants": "https://www.dorisduke.org/news/doris-duke-foundation-announces-new-grants-supporting-technology-infrastructure-in-the-performing-arts",
    "National Dance Project (reported 2025)": "https://www.nefa.org/grants/grant-programs/national-dance-project",
    "Tribal Nations Conservation Pledge": "https://www.dorisduke.org/news/doris-duke-foundation-and-partners-announce-over-100-million-for-tribal-led-conservation",
    "COVID-19 Fund to Retain Clinical Scientists": "https://www.dorisduke.org/resources/ms-magazine-reports-on-a-ddcf-led-funding-collaborative-promising-to-transform-how-biomedicine-views-caregiving",
}

PROGRAM_CONTEXT = {
    "Artists Make Technology": {
        "additionalSourceUrls": ["https://www.mozillafoundation.org/en/what-we-do/artists-make-technology/"],
    },
    "Mosaic Network and Fund": {
        "scopeNote": "This roster follows the assignment snapshot. The New York Community Trust also lists the Doris Duke Foundation for Islamic Art and credits MacKenzie Scott jointly with Dan Jewett.",
    },
    "National Dance Project (reported 2025)": {
        "scopeNote": "The two funders shown are lead funders. NEFA also lists the Aliad Fund at the Boston Foundation for special initiatives.",
    },
    "Collective to Strengthen Pathways for Health Research": {
        "additionalSourceUrls": ["https://www.dorisduke.org/grants/projects/a-new-blueprint-for-progress"],
        "scopeNote": "The eight funders shown are named in DDF’s 2024 article. DDF’s project page also lists the Prebys Foundation and refers to additional partners.",
    },
}

FUNDER_NAMES = {
    "Alaska Conservation": "Alaska Conservation Foundation",
    "Altman": "Altman Foundation",
    "American Heart Assoc.": "American Heart Association",
    "Aviv": "Aviv Foundation",
    "Bloomberg": "Bloomberg Philanthropies",
    "Booth Ferris": "Booth Ferris Foundation",
    "Burroughs Wellcome": "Burroughs Wellcome Fund",
    "Casey": "Annie E. Casey Foundation",
    "Christensen Fund": "The Christensen Fund",
    "Cullman Foundation": "Joseph & Joan Cullman Foundation for the Arts",
    "DDF": "Doris Duke Foundation",
    "Decolonizing Wealth": "Decolonizing Wealth Project",
    "Deutsche Bank Americas": "Deutsche Bank Americas Foundation",
    "Donaghue": "Donaghue Foundation",
    "Dreyfus Foundation": "Jean and Louis Dreyfus Foundation",
    "Duke Endowment": "The Duke Endowment",
    "Ford": "Ford Foundation",
    "Grousemont": "Grousemont Foundation",
    "Harman Family": "Harman Family Foundation",
    "Hewlett": "William and Flora Hewlett Foundation",
    "Hilton": "Conrad N. Hilton Foundation",
    "Howard Gilman": "Howard Gilman Foundation",
    "Jerome": "Jerome Foundation",
    "Kapor": "Kapor Foundation",
    "Lambent": "Lambent Foundation",
    "Laurie M. Tisch Fund": "Laurie M. Tisch Illumination Fund",
    "Lily Auchincloss": "Lily Auchincloss Foundation",
    "Lumina": "Lumina Foundation",
    "MacArthur": "John D. and Catherine T. MacArthur Foundation",
    "Matisse Foundation": "Pierre and Tana Matisse Foundation",
    "Mellon": "Mellon Foundation",
    "Mertz Gilmore": "Mertz Gilmore Foundation",
    "Mozilla": "Mozilla Foundation",
    "NY Community Trust": "The New York Community Trust",
    "Nathan Cummings": "Nathan Cummings Foundation",
    "Omidyar": "Omidyar Network",
    "Packard": "David and Lucile Packard Foundation",
    "Rita Allen": "Rita Allen Foundation",
    "Robertson": "Robertson Foundation",
    "Rockefeller Brothers": "Rockefeller Brothers Fund",
    "Siegel Endowment": "Siegel Family Endowment",
    "Stavros Niarchos": "Stavros Niarchos Foundation",
    "Surdna": "Surdna Foundation",
    "Templeton": "John Templeton Foundation",
    "Walder": "Walder Foundation",
}

# The reference linked a different foundation for this abbreviated name.
OMIT_WEBSITES = {"Dreyfus Foundation"}


def extract_table(page, variable):
    match = re.search(rf"\bvar {variable} = (.*?);\s*\n", page, re.DOTALL)
    if not match:
        raise ValueError(f"Reference page no longer contains the {variable} table")
    contents = match.group(1)
    if variable == "P":
        contents = re.sub(r'([,{]\s*)(n|pr|y|amt|basis|src|f)(?=\s*:)', r'\1"\2"', contents)
    return json.loads(contents)


def slug(name):
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", plain.lower()).strip("-")


def funder_amount(values):
    if values is None:
        return None
    billions, basis = values
    if basis == "FY23 AUM":
        basis = "Fiscal year 2023 assets under management"
    elif basis == "total assets, year not stated":
        basis = "Total assets (year unspecified)"
    elif basis == "2024 total assets, annual report":
        basis = "2024 total assets (annual report)"
    return {"billions": billions, "basis": basis}


def normalize(page):
    source_programs = extract_table(page, "P")
    assets = extract_table(page, "E")
    websites = extract_table(page, "WEB")
    programs = []
    memberships = defaultdict(list)
    for program in source_programs:
        name = program["n"]
        short_name, basis = PROGRAM_DETAILS[name]
        program_id = slug(name)
        amount = None
        if program["amt"] is not None:
            amount = {"millions": program["amt"], "basis": basis}
            if name == "DDF and Ford technology grants":
                amount["qualifier"] = "more than"
        programs.append({
            "id": program_id,
            "name": name,
            "shortName": short_name,
            "group": program["pr"],
            "year": program["y"],
            "sourceUrl": PROGRAM_SOURCES.get(name, program["src"]),
            "amount": amount,
            **PROGRAM_CONTEXT.get(name, {}),
        })
        for funder in program["f"]:
            memberships[funder].append(program_id)

    funders = []
    for label, program_ids in memberships.items():
        name = FUNDER_NAMES.get(label, label)
        funders.append({
            "id": slug(name),
            "name": name,
            "shortName": label,
            "programIds": program_ids,
            "endowment": funder_amount(assets.get(label)),
            "websiteUrl": None if label in OMIT_WEBSITES else websites.get(label),
        })
    funders.sort(key=lambda funder: funder["name"].casefold())
    return {"sourceUrl": SOURCE_URL, "programs": programs, "funders": funders}


def validate(data):
    programs = data["programs"]
    funders = data["funders"]
    program_ids = {program["id"] for program in programs}
    funder_ids = {funder["id"] for funder in funders}
    if len(program_ids) != len(programs) or len(funder_ids) != len(funders):
        raise ValueError("Program and funder IDs must be unique")

    rosters = defaultdict(list)
    for funder in funders:
        memberships = funder["programIds"]
        if not memberships or len(set(memberships)) != len(memberships) or not set(memberships) <= program_ids:
            raise ValueError(f"Invalid memberships for {funder['id']}")
        for program_id in memberships:
            rosters[program_id].append(funder["id"])
    if set(rosters) != program_ids or any("doris-duke-foundation" not in roster for roster in rosters.values()):
        raise ValueError("Every program must include Doris Duke Foundation")

    shared_programs = Counter(pair for roster in rosters.values() for pair in combinations(sorted(roster), 2))
    stats = {
        "programs": len(programs),
        "funders": len(funders),
        "memberships": sum(map(len, rosters.values())),
        "unique funder pairs": len(shared_programs),
        "shared-program incidences across funder pairs": sum(shared_programs.values()),
    }
    expected = {
        "programs": 13,
        "funders": 81,
        "memberships": 111,
        "unique funder pairs": 797,
        "shared-program incidences across funder pairs": 826,
    }
    if stats != expected:
        raise ValueError(f"Snapshot totals changed: {stats}")
    if shared_programs[("ford-foundation", "mellon-foundation")] != 3:
        raise ValueError("Ford and Mellon should share three programs")
    return stats


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Validate the committed data without downloading it")
    parser.add_argument("--html", type=Path, help="Optionally regenerate from a downloaded copy of the reference HTML")
    args = parser.parse_args()
    if args.check:
        data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    else:
        if args.html:
            page = args.html.read_text(encoding="utf-8")
        else:
            with urlopen(SOURCE_URL, timeout=20) as response:
                page = response.read().decode("utf-8")
        data = normalize(page)
    print(json.dumps(validate(data), indent=2))
    if not args.check:
        DATA_PATH.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
