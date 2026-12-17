"use strict";

const tableLensOffline = (() => {
  const delimiters = { comma: ",", semicolon: ";", tab: "\t", pipe: "|" };
  const numberPattern = /^[+-]?(?:[0-9]+(?:[.,][0-9]+)?|[.,][0-9]+)(?:[eE][+-]?[0-9]+)?$/;

  function* records(text, delimiter) {
    let row = [];
    let field = "";
    let quoted = false;
    let closedQuote = false;
    let touched = false;
    let line = 1;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (quoted) {
        if (char === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            quoted = false;
            closedQuote = true;
          }
        } else {
          field += char;
          if (char === "\n" || (char === "\r" && text[i + 1] !== "\n")) line++;
        }
      } else if (char === delimiter) {
        row.push(field);
        field = "";
        closedQuote = false;
        touched = true;
      } else if (char === "\r" || char === "\n") {
        if (touched) yield { cells: [...row, field], line };
        if (char === "\r" && text[i + 1] === "\n") i++;
        line++;
        row = [];
        field = "";
        closedQuote = false;
        touched = false;
      } else {
        if (closedQuote) throw new Error(`CSV parsing failed on line ${line}. Check the quotes and delimiter.`);
        if (char === '"' && !field) {
          quoted = true;
          touched = true;
          continue;
        }
        field += char;
        touched = true;
      }
    }
    if (quoted) throw new Error(`An open quote needs closing near line ${line}.`);
    if (touched) yield { cells: [...row, field], line };
  }

  function guessDelimiter(text) {
    let best = { name: "comma", share: 0, count: 0 };
    for (const [name, delimiter] of Object.entries(delimiters)) {
      const widths = [];
      try {
        for (const { cells } of records(text, delimiter)) {
          widths.push(cells.length);
          if (widths.length === 25) break;
        }
      } catch {
        continue;
      }
      if (!widths.length || widths[0] < 2) continue;
      const count = widths.filter((width) => width === widths[0]).length;
      const share = count / widths.length;
      if (share > best.share || (share === best.share && count > best.count)) best = { name, share, count };
    }
    return best.name;
  }

  async function decode(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes[0] === 255 && bytes[1] === 254) return [new TextDecoder("utf-16le").decode(bytes), "UTF-16"];
    if (bytes[0] === 254 && bytes[1] === 255) return [new TextDecoder("utf-16be").decode(bytes), "UTF-16"];
    try {
      return [new TextDecoder("utf-8", { fatal: true }).decode(bytes), "UTF-8"];
    } catch {
      return [new TextDecoder("windows-1254").decode(bytes), "Windows-1254"];
    }
  }

  function columnNames(headers) {
    const used = new Set();
    return headers.map((value, index) => {
      const base = value.trim() || `Column ${index + 1}`;
      let name = base;
      let suffix = 1;
      while (used.has(name)) name = `${base} (${++suffix})`;
      used.add(name);
      return name;
    });
  }

  function profileColumn(name, index, rows) {
    const values = rows.map((row) => row[index]).filter(Boolean);
    const nums = values.map((value) => numberPattern.test(value) ? Number(value.replace(",", ".")) : NaN);
    let numeric = null;
    if (nums.length && nums.every((number) => Math.abs(number) <= 1e100)) {
      const total = nums.reduce((sum, number) => sum + number, 0);
      numeric = { total, mean: total / nums.length, min: Math.min(...nums), max: Math.max(...nums) };
    }
    return { name, missing: rows.length - values.length, unique: new Set(values).size, numeric };
  }

  async function analyze(file, delimiter) {
    const [text, encoding] = file ? await decode(file) : [bundledSampleCsv, "UTF-8"];
    if (!text) throw new Error("The CSV file is empty.");
    if (text.includes("\0")) throw new Error("This file contains binary data. Choose a CSV file.");
    if (delimiter === "auto") delimiter = guessDelimiter(text);
    const iterator = records(text, delimiters[delimiter]);
    const headers = iterator.next().value?.cells;
    if (!headers?.some((cell) => cell.trim())) throw new Error("The first row needs at least one column name.");
    if (headers.length > 150) throw new Error("Use a file with no more than 150 columns.");
    const rows = [];
    const uniqueRows = new Set();
    let shortRows = 0;
    for (const { cells, line } of iterator) {
      if (cells.length > headers.length) throw new Error(`Line ${line} has more fields than the header. Check the delimiter and quotes.`);
      if (rows.length >= 30000 || (rows.length + 1) * headers.length > 400000) {
        throw new Error("This table is too large. Try a smaller CSV.");
      }
      const row = cells.map((cell) => cell.trim());
      if (row.length < headers.length) shortRows++;
      while (row.length < headers.length) row.push("");
      rows.push(row);
      uniqueRows.add(JSON.stringify(row));
    }
    const columns = columnNames(headers).map((name, index) => profileColumn(name, index, rows));
    return { rows, columns, delimiter, encoding, shortRows, duplicates: rows.length - uniqueRows.size,
      missing: columns.reduce((sum, column) => sum + column.missing, 0) };
  }

  return { analyze };
})();
