"""Generates docs/automations-map.svg (animated metro map → iPhone notifications).

Run: python3 scripts/build-readme-map.py
"""
from pathlib import Path

W, H = 1400, 830
CYCLE = 12.0  # seconds per animation loop
TRAVEL = 3.0  # seconds a train takes to cross its line

PAPER, SURFACE, INK, MUTED, RULE = "#F6F3EC", "#FFFDF8", "#1B1A17", "#6B665C", "#E3DDD0"

# name, color, stations [(label, type, solid)], push card (title, body) or end label
LINES = [
    ("Log every UPI payment", "#E8590C",
     [("SMS says “debited”", "ios.message_received", True),
      ("Read amount, merchant", "ai.extract", False),
      ("Add row to “Expenses”", "sheets.append_row", True)],
     ("Expense logged", "₹349 at Swiggy · Food")),
    ("Never miss a delivery", "#2F6B3A",
     [("Amazon order email", "gmail.new_email", True),
      ("Find delivery date", "ai.extract", False),
      ("All-day calendar event", "calendar.create_event", True)],
     None),
    ("Star interview invites", "#3E5C76",
     [("Any new email", "gmail.new_email", True),
      ("“From a recruiter?”", "ai.classify → filter", False),
      ("Star it", "gmail.star", True)],
     None),
    ("Sunday night recap", "#B7791F",
     [("Every Sunday, 8 pm", "schedule.weekly", True),
      ("Read this week’s calendar", "calendar.list_events", False),
      ("Summarize", "ai.summarize", False)],
     ("Your week", "6 meetings, 2 deadlines, 1 trip")),
    ("Market drop alert", "#B42318",
     [("Nifty 50 falls 3%", "markets.price_alert", True)],
     ("Nifty 50 down 3.1%", "25,120 · 2:14 pm")),
    ("Videos worth watching", "#1B1A17",
     [("New video from @veritasium", "youtube.new_video", True),
      ("One-line summary", "ai.summarize", False)],
     ("New from Veritasium", "Why the Moon is drifting away")),
]

ROW0, ROW_GAP = 214, 100
STATION_X = [110, 340, 570]
LINE_END = 880  # where straight track ends before curving into the phone

PHONE = dict(x=1020, y=104, w=340, h=680)
CARD = dict(x=PHONE["x"] + 16, w=PHONE["w"] - 32, h=66, gap=12, y0=330)
DEPARTS = {0: 0.4, 3: 2.4, 4: 4.4, 5: 6.4}  # push lines only, in card order


def esc(t: str) -> str:
    return t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def card_center(slot: int) -> float:
    return CARD["y0"] + slot * (CARD["h"] + CARD["gap"]) + CARD["h"] / 2


def build_iphone() -> str:
    out: list[str] = []
    a = out.append
    a(f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" role="img" aria-labelledby="t d">')
    a('<title id="t">What you can build with mailpilot</title>')
    a('<desc id="d">Animated transit map of six example automations. Trains run along each line; four lines end at an iPhone where a notification appears when the train arrives.</desc>')
    a(f"""<defs>
  <pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="{RULE}"/></pattern>
  <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch"/>
    <feColorMatrix values="0 0 0 0 0.1  0 0 0 0 0.1  0 0 0 0 0.09  0 0 0 0.05 0"/></filter>
  <filter id="lift" x="-10%" y="-20%" width="120%" height="160%"><feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#1B1A17" flood-opacity="0.10"/></filter>
  <style>
    .title {{ font: italic 46px "Instrument Serif", Georgia, "Times New Roman", serif; fill: {INK}; }}
    .sub {{ font: 16px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; fill: {MUTED}; }}
    .name {{ font: 600 13.5px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; fill: {INK}; }}
    .lbl {{ font: 13px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; fill: {INK}; }}
    .mono {{ font: 10.5px ui-monospace, "SF Mono", Menlo, Consolas, monospace; fill: {MUTED}; }}
    .ct {{ font: 600 12.5px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; fill: {INK}; }}
    .cb {{ font: 12px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; fill: {MUTED}; }}
    .cm {{ font: 10px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; fill: {MUTED}; }}
    .clock {{ font: 300 72px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; fill: {INK}; }}
    .date {{ font: 500 15px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; fill: {MUTED}; }}
    .track {{ fill: none; stroke-width: 7; stroke-linecap: round; stroke-linejoin: round; }}
  </style>
</defs>""")
    a(f'<rect width="{W}" height="{H}" fill="{PAPER}"/>')
    a(f'<rect x="40" y="150" width="{W - 80}" height="{H - 200}" fill="url(#dots)"/>')
    a(f'<rect width="{W}" height="{H}" filter="url(#grain)"/>')

    a('<text x="56" y="78" class="title">What you can build with mailpilot</text>')
    a('<text x="58" y="110" class="sub">Write it in plain English. Each line is one automation, each stop is a step it runs.</text>')
    # legend
    a(f'<g transform="translate(60,142)"><circle cx="8" cy="0" r="7" fill="{SURFACE}" stroke="{INK}" stroke-width="3.5"/>'
      f'<text x="24" y="4" class="mono">AI / filter step</text>'
      f'<circle cx="160" cy="0" r="8" fill="{INK}"/><text x="176" y="4" class="mono">does something</text></g>')

    # tracks (drawn under the phone)
    push_slot = {li: slot for slot, li in enumerate(sorted(DEPARTS, key=DEPARTS.get))}
    paths: dict[int, str] = {}
    for i, (_, color, stations, push) in enumerate(LINES):
        y = ROW0 + i * ROW_GAP
        if push:
            ey = card_center(push_slot[i])
            d = (f"M{STATION_X[0]} {y} H{LINE_END} "
                 f"C{LINE_END + 80} {y} {PHONE['x'] - 60} {ey} {PHONE['x'] + 30} {ey}")
        else:
            d = f"M{STATION_X[0]} {y} H{STATION_X[len(stations) - 1]}"
        paths[i] = d
        a(f'<path id="p{i}" class="track" stroke="{color}" d="{d}"/>')

    # stations + labels
    for i, (name, color, stations, push) in enumerate(LINES):
        y = ROW0 + i * ROW_GAP
        a(f'<text x="56" y="{y - 28}" class="name">{esc(name)}</text>')
        for j, (label, typ, solid) in enumerate(stations):
            x = STATION_X[j]
            last = j == len(stations) - 1 and not push
            if solid:
                a(f'<circle cx="{x}" cy="{y}" r="{12 if j == 0 or last else 10}" fill="{color}"/>')
            else:
                a(f'<circle cx="{x}" cy="{y}" r="9" fill="{SURFACE}" stroke="{color}" stroke-width="4"/>')
            if last:  # end label to the right of the terminus
                a(f'<text x="{x + 24}" y="{y - 3}" class="lbl">{esc(label)}</text>')
                a(f'<text x="{x + 24}" y="{y + 13}" class="mono">{esc(typ)}</text>')
                # terminus pulses when the train arrives
                start = 1.2 + i * 0.9
                a(f'<circle cx="{x}" cy="{y}" r="12" fill="none" stroke="{color}" stroke-width="2" opacity="0">'
                  f'<animate attributeName="r" values="12;12;26;26" keyTimes="0;{(start + TRAVEL) / CYCLE:.3f};{(start + TRAVEL + 0.8) / CYCLE:.3f};1" dur="{CYCLE}s" repeatCount="indefinite"/>'
                  f'<animate attributeName="opacity" values="0;0;0.8;0;0" keyTimes="0;{(start + TRAVEL) / CYCLE:.3f};{(start + TRAVEL + 0.05) / CYCLE:.3f};{(start + TRAVEL + 0.8) / CYCLE:.3f};1" dur="{CYCLE}s" repeatCount="indefinite"/></circle>')
            else:
                a(f'<text x="{x - 16}" y="{y + 30}" class="lbl">{esc(label)}</text>')
                a(f'<text x="{x - 16}" y="{y + 46}" class="mono">{esc(typ)}</text>')

    # trains
    for i, (_, color, stations, push) in enumerate(LINES):
        start = DEPARTS.get(i, 1.2 + i * 0.9)
        t0, t1 = start / CYCLE, (start + TRAVEL) / CYCLE
        a(f'<circle r="6" fill="{SURFACE}" stroke="{color}" stroke-width="3" opacity="0">'
          f'<animateMotion dur="{CYCLE}s" repeatCount="indefinite" keyPoints="0;0;1;1" keyTimes="0;{t0:.3f};{t1:.3f};1" calcMode="linear"><mpath href="#p{i}"/></animateMotion>'
          f'<animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;{t0:.3f};{t0 + 0.01:.3f};{t1 - 0.01:.3f};{t1:.3f};1" dur="{CYCLE}s" repeatCount="indefinite"/></circle>')

    # phone
    px, py, pw, ph = PHONE["x"], PHONE["y"], PHONE["w"], PHONE["h"]
    a(f'<rect x="{px}" y="{py}" width="{pw}" height="{ph}" rx="58" fill="{INK}"/>')
    a(f'<rect x="{px + 12}" y="{py + 12}" width="{pw - 24}" height="{ph - 24}" rx="47" fill="{PAPER}"/>')
    a(f'<rect x="{px + pw / 2 - 48}" y="{py + 26}" width="96" height="28" rx="14" fill="{INK}"/>')
    a(f'<text x="{px + pw / 2}" y="{py + 112}" class="date" text-anchor="middle">Saturday 12 December</text>')
    a(f'<text x="{px + pw / 2}" y="{py + 190}" class="clock" text-anchor="middle">9:41</text>')

    for i in sorted(DEPARTS, key=DEPARTS.get):
        slot = push_slot[i]
        _, color, _, (title, body) = LINES[i]
        cy = CARD["y0"] + slot * (CARD["h"] + CARD["gap"])
        arrive = (DEPARTS[i] + TRAVEL) / CYCLE
        a(f'<g opacity="0" filter="url(#lift)">'
          f'<animate attributeName="opacity" values="0;0;1;1;0" keyTimes="0;{arrive:.3f};{arrive + 0.03:.3f};0.94;1" dur="{CYCLE}s" repeatCount="indefinite"/>'
          f'<animateTransform attributeName="transform" type="translate" values="0 10;0 10;0 0;0 0" keyTimes="0;{arrive:.3f};{arrive + 0.04:.3f};1" dur="{CYCLE}s" repeatCount="indefinite"/>'
          f'<rect x="{CARD["x"]}" y="{cy}" width="{CARD["w"]}" height="{CARD["h"]}" rx="18" fill="{SURFACE}" stroke="{RULE}"/>'
          f'<rect x="{CARD["x"] + 12}" y="{cy + 14}" width="38" height="38" rx="10" fill="{color}"/>'
          f'<circle cx="{CARD["x"] + 31}" cy="{cy + 33}" r="7" fill="none" stroke="{SURFACE}" stroke-width="3"/>'
          f'<text x="{CARD["x"] + 62}" y="{cy + 28}" class="ct">{esc(title)}</text>'
          f'<text x="{CARD["x"] + 62}" y="{cy + 47}" class="cb">{esc(body)}</text>'
          f'<text x="{CARD["x"] + CARD["w"] - 14}" y="{cy + 26}" class="cm" text-anchor="end">now</text></g>')

    a(f'<text x="56" y="{H - 26}" class="mono">Also: forward invoices to your CA · move OTP mail to Trash · reply “driving” to texts · unsubscribe from promos · battery low → reminder</text>')
    a("</svg>")
    return "\n".join(out)


VARIANTS: dict[str, "callable"] = {}


if __name__ == "__main__":
    import importlib.util
    import sys

    extra = Path(__file__).with_name("build_readme_variants.py")
    spec = importlib.util.spec_from_file_location("variants", extra)
    mod = importlib.util.module_from_spec(spec)
    sys.modules["variants"] = mod
    spec.loader.exec_module(mod)  # type: ignore[union-attr]
    outputs = {
        "docs/automations-map.svg": build_iphone(),
        "docs/readme-images/1-metro-iphone.svg": build_iphone(),
        "docs/readme-images/2-metro-animated.svg": mod.build_metro(animated=True),
        "docs/readme-images/3-prompt-to-workflow.svg": mod.build_prompt(),
        "docs/readme-images/4-metro-static.svg": mod.build_metro(animated=False),
    }
    Path("docs/readme-images").mkdir(parents=True, exist_ok=True)
    for path, svg in outputs.items():
        Path(path).write_text(svg, encoding="utf-8")
        print("wrote", path)
