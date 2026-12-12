"""Extra README image variants (loaded by build-readme-map.py)."""
import __main__ as base

PAPER, SURFACE, INK, MUTED, RULE = base.PAPER, base.SURFACE, base.INK, base.MUTED, base.RULE
esc = base.esc


def _head(w: int, h: int, title: str, desc: str) -> list[str]:
    return [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" role="img" aria-labelledby="t d">',
        f'<title id="t">{esc(title)}</title><desc id="d">{esc(desc)}</desc>',
        f"""<defs>
  <pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="{RULE}"/></pattern>
  <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch"/>
    <feColorMatrix values="0 0 0 0 0.1  0 0 0 0 0.1  0 0 0 0 0.09  0 0 0 0.05 0"/></filter>
  <filter id="lift" x="-10%" y="-20%" width="120%" height="160%"><feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#1B1A17" flood-opacity="0.10"/></filter>
  <style>
    .title {{ font: italic 46px "Instrument Serif", Georgia, "Times New Roman", serif; fill: {INK}; }}
    .sub {{ font: 16px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; fill: {MUTED}; }}
    .name {{ font: 600 13.5px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; fill: {INK}; }}
    .lbl {{ font: 13px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; fill: {INK}; }}
    .big {{ font: 15px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; fill: {INK}; }}
    .mono {{ font: 10.5px ui-monospace, "SF Mono", Menlo, Consolas, monospace; fill: {MUTED}; }}
    .tag {{ font: 11px ui-monospace, "SF Mono", Menlo, Consolas, monospace; }}
    .hub {{ font: italic 26px "Instrument Serif", Georgia, serif; fill: {INK}; }}
    .prompt {{ font: italic 30px "Instrument Serif", Georgia, serif; fill: {INK}; }}
    .track {{ fill: none; stroke-width: 7; stroke-linecap: round; stroke-linejoin: round; }}
  </style>
</defs>""",
        f'<rect width="{w}" height="{h}" fill="{PAPER}"/>',
    ]


def _legend(a, x: int, y: int) -> None:
    a(f'<g transform="translate({x},{y})"><circle cx="8" cy="0" r="7" fill="{SURFACE}" stroke="{INK}" stroke-width="3.5"/>'
      f'<text x="24" y="4" class="mono">AI / filter step</text>'
      f'<circle cx="160" cy="0" r="8" fill="{INK}"/><text x="176" y="4" class="mono">does something</text></g>')


# --------------------------------------------------------------------------
# 2 + 4: metro map with a shared "Your iPhone" interchange (animated / static)
# --------------------------------------------------------------------------
def build_metro(animated: bool) -> str:
    W, H = 1240, 820
    lines = base.LINES
    row0, gap = 214, 100
    xs = base.STATION_X
    hub = (1080, 440)
    cycle, travel = base.CYCLE, base.TRAVEL
    out = _head(W, H, "What you can build with mailpilot",
                "Transit map of six example automations; four lines end at a shared 'Your iPhone' interchange.")
    a = out.append
    a(f'<rect x="40" y="150" width="{W - 80}" height="{H - 200}" fill="url(#dots)"/>')
    a(f'<rect width="{W}" height="{H}" filter="url(#grain)"/>')
    a('<text x="56" y="78" class="title">What you can build with mailpilot</text>')
    a('<text x="58" y="110" class="sub">Write it in plain English. Each line is one automation, each stop is a step it runs.</text>')
    _legend(a, 60, 142)

    push_lines = [i for i, l in enumerate(lines) if l[3]]
    offsets = {i: (k - (len(push_lines) - 1) / 2) * 9 for k, i in enumerate(push_lines)}
    for i, (_, color, stations, push) in enumerate(lines):
        y = row0 + i * gap
        if push:
            ey = hub[1] + offsets[i]
            d = f"M{xs[0]} {y} H860 C960 {y} {hub[0] - 120} {ey} {hub[0] - 30} {ey}"
        else:
            d = f"M{xs[0]} {y} H{xs[len(stations) - 1]}"
        a(f'<path id="m{i}" class="track" stroke="{color}" d="{d}"/>')

    for i, (name, color, stations, push) in enumerate(lines):
        y = row0 + i * gap
        a(f'<text x="56" y="{y - 28}" class="name">{esc(name)}</text>')
        for j, (label, typ, solid) in enumerate(stations):
            x = xs[j]
            last = j == len(stations) - 1 and not push
            if solid:
                a(f'<circle cx="{x}" cy="{y}" r="{12 if j == 0 or last else 10}" fill="{color}"/>')
            else:
                a(f'<circle cx="{x}" cy="{y}" r="9" fill="{SURFACE}" stroke="{color}" stroke-width="4"/>')
            if last:
                a(f'<text x="{x + 24}" y="{y - 3}" class="lbl">{esc(label)}</text>')
                a(f'<text x="{x + 24}" y="{y + 13}" class="mono">{esc(typ)}</text>')
            else:
                a(f'<text x="{x - 16}" y="{y + 30}" class="lbl">{esc(label)}</text>')
                a(f'<text x="{x - 16}" y="{y + 46}" class="mono">{esc(typ)}</text>')

    if animated:
        for i, (_, color, stations, push) in enumerate(lines):
            start = 0.3 + i * 1.2
            t0, t1 = start / cycle, min((start + travel) / cycle, 0.99)
            a(f'<circle r="6" fill="{SURFACE}" stroke="{color}" stroke-width="3" opacity="0">'
              f'<animateMotion dur="{cycle}s" repeatCount="indefinite" keyPoints="0;0;1;1" keyTimes="0;{t0:.3f};{t1:.3f};1" calcMode="linear"><mpath href="#m{i}"/></animateMotion>'
              f'<animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;{t0:.3f};{t0 + 0.01:.3f};{t1 - 0.01:.3f};{t1:.3f};1" dur="{cycle}s" repeatCount="indefinite"/></circle>')

    hx, hy = hub
    a(f'<rect x="{hx - 36}" y="{hy - 36}" width="72" height="72" rx="36" fill="{SURFACE}" stroke="{INK}" stroke-width="5"/>')
    a(f'<rect x="{hx - 11}" y="{hy - 18}" width="22" height="36" rx="5" fill="none" stroke="{INK}" stroke-width="2.5"/>')
    a(f'<circle cx="{hx}" cy="{hy + 12}" r="2" fill="{INK}"/>')
    if animated:
        a(f'<circle cx="{hx}" cy="{hy}" r="36" fill="none" stroke="#E8590C" stroke-width="3" opacity="0">'
          f'<animate attributeName="r" values="36;60" dur="1.6s" repeatCount="indefinite"/>'
          f'<animate attributeName="opacity" values="0.7;0" dur="1.6s" repeatCount="indefinite"/></circle>')
    a(f'<text x="{hx - 62}" y="{hy + 76}" class="hub">Your iPhone</text>')
    a(f'<text x="{hx - 60}" y="{hy + 95}" class="mono">push.notify</text>')
    a(f'<text x="56" y="{H - 26}" class="mono">Also: forward invoices to your CA · move OTP mail to Trash · reply “driving” to texts · unsubscribe from promos · battery low → reminder</text>')
    a("</svg>")
    return "\n".join(out)


# --------------------------------------------------------------------------
# 3: prompt → workflow (typing, then the route compiles stop by stop)
# --------------------------------------------------------------------------
def build_prompt() -> str:
    W, H = 1240, 700
    cycle = 12.0
    out = _head(W, H, "From a sentence to a workflow",
                "A plain-English request is typed, then compiled into a four-step workflow shown as a route line.")
    a = out.append
    a(f'<rect x="40" y="150" width="{W - 80}" height="{H - 190}" fill="url(#dots)"/>')
    a(f'<rect width="{W}" height="{H}" filter="url(#grain)"/>')
    a('<text x="56" y="78" class="title">From a sentence to a workflow</text>')
    a('<text x="58" y="110" class="sub">Type what you want. mailpilot turns it into steps you can test, then runs it for you.</text>')

    # composer
    cx, cy, cw, ch = 56, 190, 520, 300
    a(f'<rect x="{cx}" y="{cy}" width="{cw}" height="{ch}" rx="18" fill="{SURFACE}" stroke="{RULE}" stroke-width="1.5" filter="url(#lift)"/>')
    a(f'<text x="{cx + 28}" y="{cy + 40}" class="mono">NEW AUTOMATION</text>')
    lines = ["When a bank SMS says", "“debited”, log it to my", "Expenses sheet and", "ping me."]
    type_end = 3.2
    per = type_end / len(lines)
    for k, text in enumerate(lines):
        y = cy + 96 + k * 44
        t0, t1 = (0.2 + k * per) / cycle, (0.2 + (k + 1) * per) / cycle
        a(f'<clipPath id="c{k}"><rect x="{cx + 26}" y="{y - 32}" height="44" width="0">'
          f'<animate attributeName="width" values="0;0;470;470;0" keyTimes="0;{t0:.3f};{t1:.3f};0.95;1" dur="{cycle}s" repeatCount="indefinite"/></rect></clipPath>')
        a(f'<text x="{cx + 28}" y="{y}" class="prompt" clip-path="url(#c{k})">{esc(text)}</text>')
    # mic + create button
    a(f'<circle cx="{cx + cw - 104}" cy="{cy + ch - 40}" r="18" fill="none" stroke="{RULE}" stroke-width="1.5"/>')
    mx, my = cx + cw - 104, cy + ch - 40
    a(f'<rect x="{mx - 5}" y="{my - 11}" width="10" height="15" rx="5" fill="none" stroke="{MUTED}" stroke-width="2"/>'
      f'<path d="M{mx - 9} {my - 1} a9 9 0 0 0 18 0 M{mx} {my + 8} v4" fill="none" stroke="{MUTED}" stroke-width="2" stroke-linecap="round"/>')
    btn = (type_end + 0.4) / cycle
    a(f'<g><rect x="{cx + cw - 72}" y="{cy + ch - 58}" width="52" height="36" rx="10" fill="{INK}">'
      f'<animate attributeName="fill" values="{INK};{INK};#E8590C;{INK};{INK}" keyTimes="0;{btn:.3f};{btn + 0.02:.3f};{btn + 0.06:.3f};1" dur="{cycle}s" repeatCount="indefinite"/></rect>'
      f'<path d="M{cx + cw - 54} {cy + ch - 40} h16 m-6 -6 l6 6 l-6 6" fill="none" stroke="{SURFACE}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></g>')

    # arrow
    a(f'<path d="M600 340 H660" stroke="{MUTED}" stroke-width="2" stroke-dasharray="4 6" fill="none"/>'
      f'<path d="M654 334 l8 6 l-8 6" stroke="{MUTED}" stroke-width="2" fill="none"/>')

    # route (vertical)
    rx, ry0, rgap = 720, 196, 104
    steps = [
        ("SMS contains “debited”", "ios.message_received", True, None),
        ("Read amount, merchant, category", "ai.extract", False, "{{s1.amount}}"),
        ("Add a row to “Expenses”", "sheets.append_row", True, "₹349 · Swiggy · Food"),
        ("Notify my iPhone", "push.notify", True, "Expense logged"),
    ]
    start = type_end + 0.6
    total_len = rgap * (len(steps) - 1)
    t_line0, t_line1 = start / cycle, (start + 2.4) / cycle
    a(f'<path d="M{rx} {ry0} V{ry0 + total_len}" stroke="#E8590C" stroke-width="7" stroke-linecap="round" fill="none" '
      f'stroke-dasharray="{total_len}" stroke-dashoffset="{total_len}">'
      f'<animate attributeName="stroke-dashoffset" values="{total_len};{total_len};0;0;{total_len}" keyTimes="0;{t_line0:.3f};{t_line1:.3f};0.95;1" dur="{cycle}s" repeatCount="indefinite"/></path>')
    for k, (label, typ, solid, tag) in enumerate(steps):
        y = ry0 + k * rgap
        t = (start + k * 0.8) / cycle
        a(f'<g opacity="0"><animate attributeName="opacity" values="0;0;1;1;0" keyTimes="0;{t:.3f};{t + 0.03:.3f};0.95;1" dur="{cycle}s" repeatCount="indefinite"/>')
        if solid:
            a(f'<circle cx="{rx}" cy="{y}" r="{13 if k in (0, len(steps) - 1) else 11}" fill="#E8590C"/>')
        else:
            a(f'<circle cx="{rx}" cy="{y}" r="10" fill="{SURFACE}" stroke="#E8590C" stroke-width="4"/>')
        a(f'<text x="{rx + 34}" y="{y - 2}" class="big">{esc(label)}</text>')
        a(f'<text x="{rx + 34}" y="{y + 17}" class="mono">{esc(typ)}</text>')
        if tag:
            tw = 12 + len(tag) * 6.7
            a(f'<rect x="{rx + 34}" y="{y + 26}" width="{tw:.0f}" height="20" rx="4" fill="{SURFACE}" stroke="{RULE}"/>'
              f'<text x="{rx + 40}" y="{y + 40}" class="tag" fill="#E8590C">{esc(tag)}</text>')
        a("</g>")
    a(f'<text x="56" y="{H - 30}" class="mono">Suggest mode first: it logs what it would do. Switch to Auto when you trust it.</text>')
    a("</svg>")
    return "\n".join(out)
