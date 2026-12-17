"use strict";

const node = (id) => document.getElementById(id);
const numbers = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
const separators = { comma: "Comma", semicolon: "Semicolon", tab: "Tab", pipe: "Pipe" };
const pageSize = 20;
let result;
let visibleRows = [];
let filterData;
let source;
let page = 0;
let request = 0;

function make(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function showError(message) {
  node("error").textContent = message;
  node("error").hidden = !message;
}

function formatNumber(value) {
  const magnitude = Math.abs(value);
  return magnitude && (magnitude < 0.01 || magnitude >= 1e12)
    ? value.toExponential(2) : numbers.format(value);
}

function option(label, value) {
  const entry = make("option", label);
  entry.value = value;
  return entry;
}

function columnIndex(pattern) {
  return result.columns.findIndex(({ name }) => pattern.test(name));
}

function dateKey(value) {
  const iso = /^(\d{4}-\d{2}-\d{2})(?:$|[T ]\d)/.exec(value);
  const dotted = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value);
  const key = iso?.[1] ?? (dotted && `${dotted[3]}-${dotted[2].padStart(2, "0")}-${dotted[1].padStart(2, "0")}`);
  if (!key) return "";
  const date = new Date(`${key}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === key ? key : "";
}

function setupFilters() {
  const date = columnIndex(/^(date|tarih)$/i);
  const project = columnIndex(/^(project|proje)$/i);
  const status = columnIndex(/^(status|durum)$/i);
  const minutes = result.columns.findIndex(({ name, numeric }) => numeric && /^(minutes|dakika)$/i.test(name));
  filterData = { project, status, minutes, dates: date < 0 ? [] : result.rows.map((row) => dateKey(row[date])) };
  node("filters").hidden = date < 0 && project < 0 && status < 0;
  node("filter-start-field").hidden = date < 0;
  node("filter-end-field").hidden = date < 0;
  node("minutes-metric").hidden = minutes < 0;
  node("filter-start").value = "";
  node("filter-end").value = "";
  for (const [name, index] of [["project", project], ["status", status]]) {
    const select = node(`filter-${name}`);
    node(`filter-${name}-field`).hidden = index < 0;
    const values = index < 0 ? [] : [...new Set(result.rows.map((row) => row[index]))].sort((a, b) => a.localeCompare(b));
    filterData[`${name}Values`] = values;
    select.replaceChildren(option(name === "project" ? "All projects" : "All statuses", ""),
      ...values.map((value, key) => option(value || "(Blank)", key)));
    select.value = "";
  }
}

function applyFilters() {
  const from = node("filter-start").value;
  const to = node("filter-end").value;
  const projectKey = node("filter-project").value;
  const statusKey = node("filter-status").value;
  const active = Boolean(from || to || projectKey || statusKey);
  const invalid = Boolean(from && to && from > to);
  const { project, status, dates, projectValues, statusValues, minutes } = filterData;
  if (invalid) visibleRows = [];
  else if (!active) visibleRows = result.rows;
  else {
    visibleRows = result.rows.filter((row, index) => {
      const date = dates[index];
      return (!(from || to) || (date && (!from || date >= from) && (!to || date <= to)))
        && (projectKey === "" || row[project] === projectValues[projectKey])
        && (statusKey === "" || row[status] === statusValues[statusKey]);
    });
  }
  page = 0;
  node("clear-filters").disabled = !active;
  node("filter-result").dataset.invalid = String(invalid);
  node("filter-result").textContent = invalid
    ? "The end date must be on or after the start date."
    : `Showing ${formatNumber(visibleRows.length)} of ${formatNumber(result.rows.length)} rows`;

  let { missing, duplicates } = result;
  let totalMinutes = minutes < 0 ? 0 : result.columns[minutes].numeric.total;
  if (active) {
    missing = 0;
    totalMinutes = 0;
    const unique = new Set();
    for (const row of visibleRows) {
      for (const value of row) if (value === "") missing++;
      if (minutes >= 0 && row[minutes]) totalMinutes += Number(row[minutes].replace(",", "."));
      unique.add(JSON.stringify(row));
    }
    duplicates = visibleRows.length - unique.size;
  }
  node("rows").textContent = formatNumber(visibleRows.length);
  node("missing").textContent = formatNumber(missing);
  node("duplicates").textContent = formatNumber(duplicates);
  node("total-minutes").textContent = formatNumber(totalMinutes);
  renderChart();
  renderProfile();
  renderPreview();
}

function showDashboard(data, name) {
  result = data;
  page = 0;
  node("filename").textContent = name;
  const padded = data.shortRows ? ` · ${formatNumber(data.shortRows)} short rows padded with blanks` : "";
  node("format").textContent = `${separators[data.delimiter]} · ${data.encoding}${padded}`;
  node("columns").textContent = formatNumber(data.columns.length);

  for (const id of ["group", "profile"]) {
    node(id).replaceChildren(...data.columns.map(({ name }, index) => option(name, index)));
  }
  const group = columnIndex(/^(project|proje)$/i);
  const textColumn = data.columns.findIndex(({ numeric }) => !numeric);
  node("group").value = Math.max(0, group >= 0 ? group : textColumn);
  const measures = [option("Row count", "count")];
  data.columns.forEach((column, index) => {
    if (!column.numeric) return;
    measures.push(option(`Sum of ${column.name}`, `sum:${index}`),
      option(`Average of ${column.name}`, `mean:${index}`));
  });
  node("measure").replaceChildren(...measures);
  setupFilters();
  const { minutes } = filterData;
  if (minutes >= 0) {
    node("measure").value = `sum:${minutes}`;
    node("profile").value = minutes;
  }
  node("dashboard").hidden = false;
  applyFilters();
}

function renderChart() {
  const column = Number(node("group").value);
  const [operation, measure] = node("measure").value.split(":");
  const groups = new Map();
  for (const row of visibleRows) {
    if (operation !== "count" && row[measure] === "") continue;
    const key = row[column];
    const group = groups.get(key) ?? { count: 0, sum: 0 };
    group.count++;
    if (operation !== "count") group.sum += Number(row[measure].replace(",", "."));
    groups.set(key, group);
  }
  const ranked = [...groups].map(([key, { count, sum }]) => ({
    label: key || "(Blank)", value: operation === "count" ? count : operation === "sum" ? sum : sum / count,
  })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  const visible = ranked.slice(0, 8);
  node("chart-summary").textContent = ranked.length
    ? `Showing ${visible.length} of ${formatNumber(ranked.length)} groups, ordered by value.`
    : "No data to chart.";
  const max = Math.max(0, ...visible.map(({ value }) => value));
  const min = Math.min(0, ...visible.map(({ value }) => value));
  const range = max - min || 1;
  const chart = visible.map(({ label, value }) => {
    const row = make("li");
    const name = make("span", label, "chart-name");
    name.title = label;
    const track = make("div", undefined, "track");
    track.setAttribute("aria-hidden", "true");
    const bar = make("span", undefined, value < 0 ? "fill negative" : "fill");
    bar.style.left = `${(Math.min(0, value) - min) * 100 / range}%`;
    bar.style.width = `${Math.abs(value) * 100 / range}%`;
    track.append(bar);
    row.append(name, track, make("strong", formatNumber(value), "chart-value"));
    return row;
  });
  node("chart").replaceChildren(...chart);
}

function renderProfile() {
  const index = Number(node("profile").value);
  let { missing, unique, numeric } = result.columns[index];
  if (visibleRows !== result.rows) {
    const values = visibleRows.map((row) => row[index]).filter(Boolean);
    missing = visibleRows.length - values.length;
    unique = new Set(values).size;
    if (numeric && values.length) {
      const list = values.map((value) => Number(value.replace(",", ".")));
      const total = list.reduce((sum, value) => sum + value, 0);
      numeric = { total, mean: total / list.length, min: Math.min(...list), max: Math.max(...list) };
    } else {
      numeric = null;
    }
  }
  const metrics = [["Non-empty values", visibleRows.length - missing], ["Missing cells", missing], ["Distinct values", unique]];
  if (numeric) metrics.push(["Sum", numeric.total], ["Average", numeric.mean], ["Minimum", numeric.min], ["Maximum", numeric.max]);
  const items = metrics.map(([label, value]) => {
    const row = make("div");
    row.append(make("dt", label), make("dd", formatNumber(value)));
    return row;
  });
  node("profile-data").replaceChildren(...items);
}

function renderPreview() {
  const header = make("thead");
  const titles = make("tr");
  for (const { name } of result.columns) {
    const cell = make("th", name);
    cell.scope = "col";
    titles.append(cell);
  }
  header.append(titles);
  const body = make("tbody");
  const start = page * pageSize;
  const end = Math.min(start + pageSize, visibleRows.length);
  for (const row of visibleRows.slice(start, end)) {
    const item = make("tr");
    for (const value of row) {
      const cell = make("td", value || "—");
      if (value === "") {
        cell.dataset.missing = "";
        cell.title = "Missing value";
      }
      item.append(cell);
    }
    body.append(item);
  }
  node("table").replaceChildren(header, body);
  node("page-range").textContent = end
    ? `${formatNumber(start + 1)}–${formatNumber(end)} of ${formatNumber(visibleRows.length)} rows`
    : "No data rows";
  node("prev").disabled = page === 0;
  node("next").disabled = end >= visibleRows.length;
}

async function loadSource(file, name) {
  const id = ++request;
  showError("");
  node("loading").hidden = false;
  try {
    if (file?.size > 5 * 1024 * 1024) throw new Error("Use a CSV file no larger than 5 MB.");
    const delimiter = node("delimiter").value;
    const data = typeof tableLensOffline === "undefined"
      ? await analyzeOnServer(file, delimiter) : await tableLensOffline.analyze(file, delimiter);
    if (id === request) showDashboard(data, name);
  } catch (error) {
    if (id === request) showError(error.message);
  } finally {
    if (id === request) node("loading").hidden = true;
  }
}

async function analyzeOnServer(file, delimiter) {
  const content = file ?? await fetch("/sample.csv").then((response) => {
    if (!response.ok) throw new Error("Could not load the sample file.");
    return response.blob();
  });
  const response = await fetch(`/analyze?delimiter=${encodeURIComponent(delimiter)}`, { method: "POST", body: content });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not read the CSV.");
  return data;
}

function selectFile(file) {
  if (!file) return;
  source = { file, name: file.name };
  void loadSource(source.file, source.name);
}

function loadSample() {
  node("delimiter").value = "auto";
  source = { file: null, name: "sample.csv" };
  void loadSource(source.file, source.name);
}

node("sample").addEventListener("click", loadSample);
node("choose").addEventListener("click", () => node("file").click());
node("file").addEventListener("change", (event) => {
  selectFile(event.target.files[0]);
  event.target.value = "";
});
node("delimiter").addEventListener("change", () => { if (source) void loadSource(source.file, source.name); });
node("group").addEventListener("change", renderChart);
node("measure").addEventListener("change", renderChart);
node("profile").addEventListener("change", renderProfile);
for (const id of ["filter-start", "filter-end", "filter-project", "filter-status"]) {
  node(id).addEventListener("change", applyFilters);
}
node("clear-filters").addEventListener("click", () => {
  for (const id of ["filter-start", "filter-end", "filter-project", "filter-status"]) node(id).value = "";
  applyFilters();
});
node("prev").addEventListener("click", () => { page--; renderPreview(); });
node("next").addEventListener("click", () => { page++; renderPreview(); });

const drop = node("drop");
drop.addEventListener("dragover", (event) => { event.preventDefault(); drop.dataset.drag = "true"; });
drop.addEventListener("dragleave", (event) => { if (!drop.contains(event.relatedTarget)) delete drop.dataset.drag; });
drop.addEventListener("drop", (event) => {
  event.preventDefault();
  delete drop.dataset.drag;
  selectFile(event.dataTransfer.files[0]);
});
loadSample();
