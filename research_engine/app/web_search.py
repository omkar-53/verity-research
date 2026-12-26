"""Optional web discovery with restricted public HTTPS document fetching."""
import http.client
import ipaddress
import socket
from html.parser import HTMLParser
from urllib.parse import urlencode, urljoin, urlsplit
from urllib.request import Request

from app.search import read_json, tls_context


class PageText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.hidden = 0
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag in {"script", "style", "nav", "footer", "header", "aside", "noscript"}:
            self.hidden += 1
        if not self.hidden and tag in {"p", "br", "li", "h1", "h2", "h3", "section"}:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in {"script", "style", "nav", "footer", "header", "aside", "noscript"}:
            self.hidden = max(0, self.hidden - 1)
        if not self.hidden and tag in {"p", "li", "section"}:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


class PublicHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, host, address):
        super().__init__(host, timeout=10, context=tls_context())
        self.address = address

    def connect(self):
        sock = socket.create_connection((self.address, 443), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def public_address(url):
    parsed = urlsplit(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.port not in (None, 443):
        raise ValueError("Only public HTTPS pages are supported")
    addresses = {entry[4][0] for entry in socket.getaddrinfo(parsed.hostname, 443, type=socket.SOCK_STREAM)}
    parsed_addresses = [ipaddress.ip_address(address) for address in addresses]
    if not addresses or any(not address.is_global or address.is_multicast or address.is_reserved for address in parsed_addresses):
        raise ValueError("Nonpublic address")
    return parsed, sorted(addresses)[0]


def fetch_page(url):
    # Resolve and pin the public IP for each redirect to prevent DNS rebinding.
    for _ in range(4):
        parsed, address = public_address(url)
        connection = PublicHTTPSConnection(parsed.hostname, address)
        try:
            path = parsed.path or "/"
            if parsed.query:
                path += "?" + parsed.query
            connection.request("GET", path, headers={"User-Agent": "VerityResearch/1.0", "Accept": "text/html,text/plain"})
            response = connection.getresponse()
            if response.status in (301, 302, 303, 307, 308):
                location = response.getheader("Location")
                if not location:
                    return []
                url = urljoin(url, location)
                continue
            if response.status != 200:
                return []
            content_type = response.getheader("Content-Type", "").lower()
            if "text/html" not in content_type and "text/plain" not in content_type:
                return []
            body = response.read(1_000_001)
            if len(body) > 1_000_000:
                return []
            text = body.decode("utf-8", errors="replace")
            if "text/html" in content_type:
                parser = PageText()
                parser.feed(text)
                text = "".join(parser.parts)
            return [{"text": line.strip(), "location": f"Web section {i + 1}"}
                    for i, line in enumerate(text.splitlines()) if len(line.strip()) >= 35][:100]
        finally:
            connection.close()
    return []


def search_web(query, api_key):
    if not api_key:
        return []
    url = "https://serpapi.com/search.json?" + urlencode({"engine": "google", "q": query, "api_key": api_key})
    data = read_json(Request(url))
    results = []
    for item in (data.get("organic_results") or [])[:5]:
        link = item.get("link", "")
        if not link.startswith("https://") or not item.get("title"):
            continue
        try:
            sections = fetch_page(link)
        except (OSError, ValueError, http.client.HTTPException):
            sections = []
        results.append({"id": link, "title": item["title"], "url": link, "authors": [],
                        "provider": "Google via SerpApi", "access": "full" if sections else "metadata",
                        "sections": sections})
    return results
