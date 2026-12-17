# TableLens

TableLens is a local CSV explorer written in Python and vanilla JavaScript. Drop in a CSV file to compare groups, inspect numeric columns, and find blank or repeated data. The bundled sample uses the same columns as a Devtrail export.

[Open the live demo](https://ahalpars.github.io/tablelens/)

## Open without a server

Double-click `TableLens.html`. It includes the sample and runs directly in the browser, including CSV upload. Rebuild this file after editing the source with `python build_standalone.py`.

## Run the Python server

From this folder, run:

```sh
python app.py --open
```

Python 3.9 or newer is required. The app opens at <http://127.0.0.1:8765>. No packages need installing. Stop the local server with Ctrl+C. If port 8765 is busy, pass `--port 8766`.

## Explore a dataset

- Click **Load sample** or drop a CSV into the upload area.
- Use **From**, **To**, **Project**, and **Status** to narrow the dashboard. Date bounds include both selected days. Filters appear when the file contains the corresponding English or Turkish column headers. Date values can use YYYY-MM-DD or DD.MM.YYYY.
- Use **Group by** and **Measure** to compare row counts, sums, or averages. For Devtrail exports, the app defaults to total Minutes by Project.
- Use **Column statistics** to see missing and distinct values, plus numeric summaries where applicable.
- Page through the data preview. Blank cells are highlighted, and the duplicate count reports repeated rows beyond the first occurrence.

In standalone mode, files are processed in memory in the browser. The Python mode processes them on your computer through the local server. The upload limit is 5 MB. The first record should contain column names. Comma, semicolon, tab, and pipe separators are supported, and the delimiter can be set manually. Numeric columns support either a comma or a period as a decimal mark.
