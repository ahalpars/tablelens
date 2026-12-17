import json
from pathlib import Path


root = Path(__file__).resolve().parent
html = (root / "dashboard.html").read_text(encoding="utf-8")
css = (root / "styles.css").read_text(encoding="utf-8")
sample = json.dumps((root / "sample.csv").read_text(encoding="utf-8")).replace("<", "\\u003C")
offline = (root / "offline.js").read_text(encoding="utf-8")
dashboard = (root / "dashboard.js").read_text(encoding="utf-8")

html = html.replace('<link rel="stylesheet" href="/styles.css">', f"<style>\n{css}</style>")
html = html.replace('<script src="/app.js" defer></script>', "")
scripts = f"<script>const bundledSampleCsv = {sample};</script>\n"
scripts += f"<script>\n{offline}\n</script>\n<script>\n{dashboard}\n</script>\n"
html = html.replace("</body>", scripts + "</body>")
(root / "TableLens.html").write_text(html, encoding="utf-8")
