#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""重建 links/index.html 的清單區（只換 LINKS:START/END 之間）。

作品文字與圖一律從首頁 ../index.html 的作品卡抓（12/1 老闆：「這個也要比照官網更新
以後要一起更新不要忘了」），links.json 只放首頁沒有的東西（最新、圖示、更多）。
所以改首頁作品卡後跑一次這支，連結頁就跟著更新，不會再各寫一份。

用法（在 links 資料夾，不需要任何套件）：
  python3 build.py          重建
  python3 build.py --check  只檢查：連結頁跟首頁不一致就離開碼 1（提交前檢查與發佈前用）
"""
import json, os, re, sys, html
H = os.path.dirname(os.path.abspath(__file__))
e = html.escape
d = json.load(open(os.path.join(H, "links.json"), encoding="utf-8"))
home = open(os.path.join(H, "..", "index.html"), encoding="utf-8").read()


def text(s):
    return html.unescape(re.sub(r"<[^>]+>", "", s)).strip()


def home_cards():
    cards = []
    for m in re.finditer(r'<a class="card" href="([^"]+)">(.*?)</a>', home, re.S):
        href, body = m.group(1), m.group(2)
        g = lambda pat: (re.search(pat, body, re.S) or [None, ""])[1]
        cards.append({
            "href": href,
            "name": text(g(r"<h3>(.*?)</h3>")),
            "use": text(g(r'<p class="card-use">(.*?)</p>')),
            "result": text(g(r'<p class="card-result">(.*?)</p>')),
            "action": text(g(r'<span class="card-action">(.*?)</span>')),
            "photo": g(r'<source media="\(max-width: 600px\)" srcset="([^"]+)"') or g(r'<img src="([^"]+)"'),
            "alt": html.unescape(g(r'alt="([^"]*)"')),
        })
    if len(cards) < 3 or not all(c["name"] and c["use"] for c in cards):
        sys.exit("首頁作品卡抓不到（class=\"card\" 結構改了？）請先修 build.py")
    return cards


def tgt(i): return ' target="_blank" rel="noopener"' if i.get("external") else ""


def more_item(i):
    img = f'<img src="{e(i["img"])}" alt="" width="200" height="130">' if i.get("img") else ""
    cls = ' class="plain"' if i.get("plain") else ""
    tag = f'<span class="tag">{e(i["tag"])}</span>' if i.get("tag") else ""
    return (f'    <a{cls} href="{e(i["href"])}"{tgt(i)}>{img}<div><b>{tag}{e(i["name"])}</b>'
            f'<small>{e(i["desc"])}</small></div><span class="chev"></span></a>')


def note_of(c):
    # 首頁「你會得到」裡的未開放說明（例：會心電腦版尚未開放）要跟著帶，不能只留好聽的半句
    m = re.search(r"（[^（）]*尚未[^（）]*）", c["result"])
    return m.group(0) if m else ""


def row(c):
    icon = d["icons"].get(c["name"])
    if not icon:
        sys.exit(f"首頁多了作品「{c['name']}」，links.json 的 icons 沒有它的圖示，請補上")
    return (f'    <a class="row" href="{e(c["href"])}"><img src="{e(icon)}" alt="" width="60" height="60">'
            f'<div><b>{e(c["name"])}</b><small>{e(c["use"] + note_of(c))}</small></div><span class="chev"></span></a>')


def build():
    cards = home_cards()
    h = d["hero"]
    hc = next((c for c in cards if c["name"] == h["name"]), None)
    if not hc:
        sys.exit(f"首頁找不到主打「{h['name']}」的作品卡")
    out = []
    la = d.get("latest")
    if la and la["items"]:
        out += [f'  <h2 class="label">{e(la["title"])}</h2>', '  <div class="more">'] + [more_item(i) for i in la["items"]] + ['  </div>', '']
    result = hc["result"].replace("你會得到：", "", 1).strip()
    out += [f'  <h2 class="label">{e(h["title"])}</h2>',
            f'  <a class="hero" href="{e(hc["href"])}">', '    <div class="hero-top">',
            f'      <img class="ic" src="{e(d["icons"][hc["name"]])}" alt="" width="72" height="72"><div><b>{e(hc["name"])}</b><small>{e(h["tagline"])}</small></div>',
            '    </div>',
            f'    <img class="ph" src="{e(hc["photo"])}" alt="{e(hc["alt"])}" width="800" height="450">',
            f'    <p>{e(hc["use"])}</p>',
            f'    <p class="get"><strong>你會得到：</strong>{e(result)}</p>',
            f'    <span class="go">{e(hc["action"])}</span>', f'    <div class="sub">{e(h["note"])}</div>', '  </a>', '',
            f'  <h2 class="label">{e(d["works"]["title"])}</h2>', '  <nav class="list" aria-label="Fervela.ai 的作品">']
    out += [row(c) for c in cards if c is not hc] + ['  </nav>', '', f'  <h2 class="label">{e(d["more"]["title"])}</h2>', '  <div class="more">']
    out += [more_item(i) for i in d["more"]["items"]] + ['  </div>']
    p = os.path.join(H, "index.html")
    s = open(p, encoding="utf-8").read()
    a = s.index("<!--LINKS:START-->") + len("<!--LINKS:START-->")
    b = s.index("<!--LINKS:END-->")
    return p, s, s[:a] + "\n" + "\n".join(out) + "\n  " + s[b:]


def miles_sync_check():
    """12/15 起 /links/ 跟 miles.fervela.ai 同一版（老闆「可以跟miles.fervela.ai同步就好」、選第 5 款）。
    頁面改手寫、沒有 LINKS 標記；仍守 12/1「以後要一起更新不要忘了」：首頁每張作品卡的網址都要出現在連結頁。"""
    s = open(os.path.join(H, "index.html"), encoding="utf-8").read()
    miss = [c["href"] for c in home_cards() if c["href"] not in s and ("https://fervela.ai" + c["href"]) not in s]
    if miss:
        sys.exit("連結頁 /links/ 少了首頁的作品：" + "、".join(miss) + "（手寫頁，請把它加進作品區）")
    print("連結頁（同步個人頁版）涵蓋首頁全部作品")


if __name__ == "__main__":
    if "<!--LINKS:START-->" not in open(os.path.join(H, "index.html"), encoding="utf-8").read():
        miles_sync_check()
        sys.exit(0)
    p, old, new = build()
    if "--check" in sys.argv:
        if old != new:
            sys.exit("連結頁 /links/ 跟首頁作品卡不一致：在 links 資料夾跑 python3 build.py 再提交")
        print("連結頁跟首頁作品卡一致")
    else:
        open(p, "w", encoding="utf-8").write(new)
        print("links/index.html 已更新（作品取自首頁）")
