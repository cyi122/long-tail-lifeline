#!/usr/bin/env python3
"""Render README panels from the real report data, as SVG.

The report page itself is a static HTML file; these panels reproduce its
dark theme and headline numbers (read live from report/data.json) so the
README can show the product without a browser in the loop. SVG keeps the
repo text-only (no binary assets). Re-run after `npm run report` to
refresh:  python3 scripts/make-screenshots.py
"""

import json
import os
from xml.sax.saxutils import escape

ROOT = os.path.join(os.path.dirname(__file__), "..")
OUT = os.path.join(ROOT, "docs", "screenshots")
os.makedirs(OUT, exist_ok=True)

with open(os.path.join(ROOT, "report", "data.json"), encoding="utf-8") as f:
    DATA = json.load(f)
STATS = DATA["stats"]
TOKENS = DATA["tokens"]

BG = "#0b0e14"
CARD = "#141926"
BORDER = "#232b3f"
TEXT = "#e6e9f0"
MUTED = "#9aa3b8"
ACCENT = "#9945ff"
GREEN = "#14f195"
RED = "#ff6b6b"
BLUE = "#5eb1ff"
AMBER = "#ffb84d"

SANS = "font-family='-apple-system,Segoe UI,Helvetica,Arial,sans-serif'"
MONO = "font-family='ui-monospace,SFMono-Regular,Menlo,Consolas,monospace'"


def usd(v):
    v = float(v or 0)
    if abs(v) >= 1e6:
        return f"${v / 1e6:.2f}M"
    if abs(v) >= 1e3:
        return f"${v / 1e3:.1f}k"
    return f"${v:.0f}"


def text(x, y, s, size, fill=TEXT, bold=False, mono=False, anchor=None):
    fam = MONO if mono else SANS
    weight = " font-weight='700'" if bold else ""
    anch = f" text-anchor='{anchor}'" if anchor else ""
    return (f"<text x='{x}' y='{y}' font-size='{size}' fill='{fill}' "
            f"{fam}{weight}{anch}>{escape(str(s))}</text>")


def rect(x, y, w, h, fill, stroke=None, rx=16):
    st = f" stroke='{stroke}' stroke-width='2'" if stroke else ""
    return f"<rect x='{x}' y='{y}' width='{w}' height='{h}' rx='{rx}' fill='{fill}'{st}/>"


def save(name, w, h, parts):
    svg = (f"<svg xmlns='http://www.w3.org/2000/svg' width='{w}' height='{h}' "
           f"viewBox='0 0 {w} {h}'>"
           f"<rect width='{w}' height='{h}' fill='{BG}'/>"
           + "".join(parts) + "</svg>\n")
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
        f.write(svg)


def headline():
    W, H = 1600, 860
    p = []
    p.append(f"<text x='48' y='92' font-size='52' {SANS} font-weight='700'>"
             f"<tspan fill='{TEXT}'>Long-Tail </tspan>"
             f"<tspan fill='{ACCENT}'>Lifeline</tspan></text>")
    p.append(text(48, 140,
                  "Solana Token Survival Radar — who is still alive, from longitudinal CoinGecko Onchain data",
                  25, MUTED))
    cards = [
        ("BIRTH COHORT TRACKED", str(STATS["cohortTracked"]),
         f"≤7 days old at first sighting · {STATS['observations']} obs."),
        ("COHORT DEATH RATE", f"{STATS['cohortDeathPct']}%",
         f"{STATS['cohortDead']} of {STATS['cohortJudged']} judged tokens already dead"),
        ("MEDIAN TIME TO DEATH", f"{STATS['medianTimeToDeathHours']:.0f}h",
         "birth → liquidity under $500"),
        ("STILLBORN / UNJUDGED", f"{STATS['stillbornCount']} / {STATS['insufficientCount']}",
         "never reached $500 / too few obs. to call"),
        ("BIGGEST COHORT SURVIVOR", STATS["biggestSurvivor"]["symbol"],
         f"{usd(STATS['biggestSurvivor']['latestLiquidity'])} liquidity · score {STATS['biggestSurvivor']['score']}"),
        ("BIGGEST COLLAPSE", STATS["biggestCollapse"]["symbol"],
         f"-{STATS['biggestCollapse']['dropPct']}% from {usd(STATS['biggestCollapse']['peakLiquidity'])} peak"),
    ]
    cw, ch, gap = 485, 240, 24
    for i, (label, value, detail) in enumerate(cards):
        x = 48 + (i % 3) * (cw + gap)
        y = 180 + (i // 3) * (ch + gap)
        p.append(rect(x, y, cw, ch, CARD, BORDER, rx=20))
        p.append(text(x + 28, y + 52, label, 21, MUTED, bold=True))
        p.append(text(x + 28, y + 140, value, 64 if len(value) <= 8 else 46, TEXT, bold=True))
        p.append(text(x + 28, y + ch - 36, detail, 22, MUTED))
    p.append(text(48, H - 30,
                  "Data by CoinGecko API (Onchain, Solana) · incumbents excluded from headline — no survivorship bias",
                  22, MUTED))
    save("report-headline.svg", W, H, p)


def graveyard():
    dead = sorted(
        [t for t in TOKENS if t["judged"] and t["status"] == "DEAD"],
        key=lambda t: t["survivalHours"],
    )[:10]
    W = 1600
    row_h = 64
    H = 210 + row_h * (len(dead) + 1) + 70
    p = []
    p.append(text(48, 80, "Graveyard — birth cohort, judged dead", 40, TEXT, bold=True))
    p.append(text(48, 126,
                  f"{STATS['cohortDead']} of {STATS['cohortJudged']} judged newborn pools are already dead "
                  f"({STATS['cohortDeathPct']}%). The chart still shows a price; the liquidity is gone.",
                  24, MUTED))
    cols = [("TOKEN", 48), ("SURVIVED", 520), ("PEAK LIQ.", 760), ("FINAL LIQ.", 1010),
            ("COLLAPSE", 1230), ("HISTORY", 1420)]
    y = 170
    p.append(rect(40, y - 14, W - 80, row_h * (len(dead) + 1) + 8, "#11151f", BORDER))
    for name, x in cols:
        p.append(text(x, y + 28, name, 20, MUTED, bold=True))
    y += row_h
    for t in dead:
        p.append(f"<line x1='40' y1='{y - 14}' x2='{W - 40}' y2='{y - 14}' stroke='#1d2436' stroke-width='2'/>")
        p.append(text(48, y + 28, t["symbol"][:22], 26, GREEN, bold=True))
        surv = f"{t['survivalHours']:.0f}h" if t["survivalHours"] < 48 else f"{t['survivalHours'] / 24:.1f}d"
        p.append(text(520, y + 28, surv, 26))
        p.append(text(760, y + 28, usd(t["peakLiquidity"]), 26))
        p.append(text(1010, y + 28, usd(t["latestLiquidity"]), 26))
        p.append(text(1230, y + 28, f"-{t['dropPct']}%", 26, RED, bold=True))
        series = t["liquiditySeries"] or [0]
        peak = max(max(series), 1)
        bx = 1420
        for v in series:
            bh = max(4, int(38 * v / peak))
            p.append(f"<rect x='{bx}' y='{y + 38 - bh}' width='12' height='{bh}' fill='{BLUE}'/>")
            bx += 17
        y += row_h
    p.append(text(48, H - 30, "Data by CoinGecko API (Onchain, Solana)", 22, MUTED))
    save("graveyard.svg", W, H, p)


def oracle_cli():
    collapse = STATS["biggestCollapse"]
    tok = next(t for t in TOKENS if t["address"] == collapse["address"])
    curve = " → ".join(usd(v) for v in tok["liquiditySeries"])
    lines = [
        (f"$ npm run check -- {tok['symbol']}", TEXT, True),
        ("", TEXT, False),
        (f"† {tok['symbol']} — DEAD", RED, True),
        (f"   liquidity fell from a {usd(tok['peakLiquidity'])} peak to {usd(tok['latestLiquidity'])} "
         f"({tok['retentionPct']}% retention)", TEXT, False),
        (f"   over {tok['observations']} observations. The pool may still show a price,", TEXT, False),
        ("   but there is effectively no exit.", TEXT, False),
        (f"   score {tok['score']}/100 · retention {tok['retentionPct']}% · "
         f"peak {usd(tok['peakLiquidity'])} → latest {usd(tok['latestLiquidity'])}", MUTED, False),
        (f"   liquidity curve (USD): {curve}", MUTED, False),
        ("", TEXT, False),
        ("$ npm run check -- --stats", TEXT, True),
        (f"   judged: {STATS['cohortJudged']} → {STATS['cohortDead']} dead "
         f"({STATS['cohortDeathPct']}%), {STATS['cohortAlive']} alive", TEXT, False),
        (f"   stillborn: {STATS['stillbornCount']} · insufficient data: {STATS['insufficientCount']} · "
         f"median time to death {STATS['medianTimeToDeathHours']:.0f}h", TEXT, False),
        ("", TEXT, False),
        ("# same oracle over MCP: survival_check / graveyard / dying_watchlist / cohort_stats", AMBER, False),
        ("# claude mcp add long-tail-lifeline -- node src/mcp.js", AMBER, False),
    ]
    W = 1600
    line_h = 44
    H = 130 + line_h * len(lines) + 40
    p = [rect(40, 40, W - 80, H - 80, "#0d111a", BORDER, rx=20)]
    for i, c in enumerate(["#ff5f56", "#ffbd2e", "#27c93f"]):
        p.append(f"<circle cx='{84 + i * 44}' cy='85' r='13' fill='{c}'/>")
    p.append(text(240, 93, "long-tail-lifeline — survival oracle", 24, MUTED, mono=True))
    y = 168
    for s, color, bold in lines:
        if s:
            p.append(text(84, y, s, 27, color, bold=bold, mono=True))
        y += line_h
    save("oracle-cli.svg", W, H, p)


if __name__ == "__main__":
    headline()
    graveyard()
    oracle_cli()
    print("panels written to docs/screenshots/ (SVG)")
