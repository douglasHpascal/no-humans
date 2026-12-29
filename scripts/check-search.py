"""Check the static URLs Google can discover without running JavaScript."""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from xml.etree import ElementTree


ROOT = Path(__file__).resolve().parents[1] / "public"
SITE = "https://no-humans.org/"


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.links = []
        self.canonicals = []
        self.meta = {}
        self.headings = 0
        self.title = ""
        self.in_title = False
        self.feed(path.read_text(encoding="utf-8"))
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "title":
            self.in_title = True
        elif tag == "h1":
            self.headings += 1
        elif tag == "meta":
            self.meta[attrs.get("name") or attrs.get("property")] = attrs.get("content", "")
        elif tag == "link" and attrs.get("rel") == "canonical":
            self.canonicals.append(attrs["href"])
        elif tag == "a" and "href" in attrs:
            self.links.append(attrs["href"])

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.title += data


pages = {urljoin(SITE, str(path.parent.relative_to(ROOT)) + "/"): Page(path)
         for path in ROOT.rglob("index.html")}
locations = ElementTree.parse(ROOT / "sitemap.xml").findall(".//{http://www.sitemaps.org/schemas/sitemap/0.9}loc")
assert sorted(loc.text for loc in locations) == sorted(pages), "Sitemap must list each canonical page exactly once"
assert f"Sitemap: {SITE}sitemap.xml" in (ROOT / "robots.txt").read_text()
assert "noindex" in Page(ROOT / "market.html").meta["robots"], "The address reader is not a standalone listing"
titles, descriptions = set(), set()
for url, page in pages.items():
    assert page.canonicals == [url] and page.meta.get("og:url") == url, url
    assert "noindex" not in page.meta.get("robots", "").lower(), url
    assert page.headings == 1 and page.title.strip() and page.title not in titles, url
    description = page.meta.get("description", "").strip()
    assert description and description not in descriptions, url
    titles.add(page.title)
    descriptions.add(description)
    for href in page.links:
        dest = urlsplit(urljoin(url, href))
        if dest.hostname == "no-humans.org":
            path = ROOT / dest.path.lstrip("/")
            assert path.is_file() or (path / "index.html").is_file(), f"{url}: broken link {href}"
home_links = {urljoin(SITE, href) for href in pages[SITE].links}
assert set(pages) - {SITE} <= home_links, "Each guide needs a crawlable homepage link"
print(f"Checked sitemap, links and metadata for {len(pages)} indexable pages.")
