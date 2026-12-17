import argparse
import csv
import io
import json
import math
import re
import webbrowser
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from itertools import islice
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


ROOT = Path(__file__).resolve().parent
MAX_BYTES = 5 * 1024 * 1024
MAX_ROWS, MAX_COLUMNS, MAX_CELLS = 30_000, 150, 400_000
SEPARATORS = {"comma": ",", "semicolon": ";", "tab": "\t", "pipe": "|"}
NUMBER = re.compile(r"[+-]?(?:[0-9]+(?:[.,][0-9]+)?|[.,][0-9]+)(?:[eE][+-]?[0-9]+)?")
ASSETS = {
    "/": ("dashboard.html", "text/html; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    "/app.js": ("dashboard.js", "text/javascript; charset=utf-8"),
    "/sample.csv": ("sample.csv", "text/csv; charset=utf-8"),
}


def decode_csv(content):
    if content.startswith((b"\xff\xfe", b"\xfe\xff")):
        return content.decode("utf-16"), "UTF-16"
    for codec, name in (("utf-8-sig", "UTF-8"), ("cp1254", "Windows-1254"), ("cp1252", "Windows-1252")):
        try:
            return content.decode(codec), name
        except UnicodeDecodeError:
            continue
    raise ValueError("Save your file as UTF-8 CSV and try again.")


def guess_separator(text):
    best_score = (0, 0)
    best_name = "comma"
    for name, separator in SEPARATORS.items():
        reader = csv.reader(io.StringIO(text, newline=""), delimiter=separator, strict=True)
        try:
            widths = [len(row) for row in islice((row for row in reader if row), 25)]
        except csv.Error:
            continue
        if not widths or widths[0] < 2:
            continue
        matching = widths.count(widths[0])
        score = (matching / len(widths), matching)
        if score > best_score:
            best_score, best_name = score, name
    return best_name


def numeric_value(value):
    if not NUMBER.fullmatch(value):
        return None
    number = float(value.replace(",", "."))
    return number if abs(number) <= 1e100 else None


def column_names(headers):
    names = []
    used = set()
    for index, label in enumerate(headers, 1):
        base = label.strip() or f"Column {index}"
        name, suffix = base, 1
        while name in used:
            suffix += 1
            name = f"{base} ({suffix})"
        used.add(name)
        names.append(name)
    return names


def analyze_csv(content, separator_name="auto"):
    if not content:
        raise ValueError("The CSV file is empty.")
    text, encoding = decode_csv(content)
    if "\x00" in text:
        raise ValueError("This file contains binary data. Choose a CSV file.")
    if separator_name == "auto":
        separator_name = guess_separator(text)
    if separator_name not in SEPARATORS:
        raise ValueError("Choose a supported delimiter.")

    reader = csv.reader(io.StringIO(text, newline=""), delimiter=SEPARATORS[separator_name], strict=True)
    records = (row for row in reader if row)
    try:
        headers = next(records, None)
        if headers is None or not any(cell.strip() for cell in headers):
            raise ValueError("The first row needs at least one column name.")
        if len(headers) > MAX_COLUMNS:
            raise ValueError(f"Use a file with no more than {MAX_COLUMNS} columns.")
        names = column_names(headers)
        rows = []
        short_rows = 0
        for row in records:
            if len(row) > len(headers):
                raise ValueError(f"Line {reader.line_num} has more fields than the header. Check the delimiter and quotes.")
            if len(rows) >= MAX_ROWS or (len(rows) + 1) * len(headers) > MAX_CELLS:
                raise ValueError("This table is too large. Try a smaller CSV.")
            if len(row) < len(headers):
                short_rows += 1
            rows.append([cell.strip() for cell in row] + [""] * (len(headers) - len(row)))
    except csv.Error as error:
        raise ValueError(f"CSV parsing failed near line {reader.line_num}. Check the quotes and delimiter.") from error

    profiles = []
    for index, name in enumerate(names):
        values = [row[index] for row in rows if row[index]]
        numeric = [numeric_value(value) for value in values]
        stats = None
        if numeric and all(value is not None for value in numeric):
            total = math.fsum(numeric)
            stats = {"total": total, "mean": total / len(numeric), "min": min(numeric), "max": max(numeric)}
        profiles.append({"name": name, "missing": len(rows) - len(values), "unique": len(set(values)), "numeric": stats})

    count = Counter(tuple(row) for row in rows)
    return {
        "rows": rows,
        "columns": profiles,
        "delimiter": separator_name,
        "encoding": encoding,
        "shortRows": short_rows,
        "missing": sum(column["missing"] for column in profiles),
        "duplicates": sum(quantity - 1 for quantity in count.values()),
    }


class TableLensHandler(BaseHTTPRequestHandler):
    def send_bytes(self, status, body, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, status, data):
        self.send_bytes(status, json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8"),
                        "application/json; charset=utf-8")

    def valid_host(self):
        return self.headers.get("Host") in {f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}"}

    def do_GET(self):
        asset = ASSETS.get(urlsplit(self.path).path)
        if not self.valid_host():
            self.send_error(403)
        elif asset:
            filename, content_type = asset
            self.send_bytes(200, (ROOT / filename).read_bytes(), content_type)
        else:
            self.send_error(404)

    def do_POST(self):
        location = urlsplit(self.path)
        host = self.headers.get("Host")
        if not self.valid_host() or self.headers.get("Origin") not in (None, f"http://{host}"):
            self.send_error(403)
            return
        if location.path != "/analyze":
            self.send_error(404)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            size = 0
        if size > MAX_BYTES:
            self.send_json(413, {"error": "Use a CSV file no larger than 5 MB."})
        elif size <= 0:
            self.send_json(400, {"error": "The CSV file is empty."})
        else:
            separator = parse_qs(location.query).get("delimiter", ["auto"])[0]
            try:
                result = analyze_csv(self.rfile.read(size), separator)
            except ValueError as error:
                self.send_json(400, {"error": str(error)})
            else:
                self.send_json(200, result)

    def log_message(self, format, *args):
        pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Run the TableLens CSV dashboard.")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--open", action="store_true", help="Open TableLens in your default browser")
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), TableLensHandler) as server:
        url = f"http://127.0.0.1:{server.server_port}"
        print(f"TableLens is available at {url}", flush=True)
        if args.open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
