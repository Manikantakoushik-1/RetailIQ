"use strict";
const content = document.querySelector("#content");
const titles = {
  overview: "Overview",
  customers: "Customers",
  products: "Products",
  churn: "Churn intelligence",
  value: "Customer value",
  recommendations: "Recommendations",
  campaigns: "Campaign planning",
  models: "Model operations",
  architecture: "Architecture",
};
const esc = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
// The checked-in synthetic ledger and model artifacts remain in GBP.
// This deliberately fixed display rate is illustrative, not a market FX quote.
const DEMO_INR_PER_GBP = 100;
const CAMPAIGN_DEFAULT_COST = 0.25 * DEMO_INR_PER_GBP;
const CAMPAIGN_MAX_COST = 1000 * DEMO_INR_PER_GBP;
const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});
const rupeeBudget = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const money = (pence) => rupees.format((pence / 100) * DEMO_INR_PER_GBP);
const n = (value) => new Intl.NumberFormat("en-IN").format(value);
const percent = (x) => (100 * x).toFixed(1) + "%";
let data,
  period = 60,
  page = 0,
  query = "",
  filter = "",
  product = 0;
const route = () =>
  Object.hasOwn(titles, location.hash.slice(1))
    ? location.hash.slice(1)
    : "overview";
const p = () => data.periods.find((x) => x.days === period);
const m = () => data.models;
const intro = (name, subtitle, scope = true) =>
  `<div class="intro"><div><p class="eyebrow">Retail intelligence</p><h1>${esc(name)}</h1><p>${esc(subtitle)}</p></div>${scope ? '<label>Historical window<select id="period" aria-label="Historical window">' + [30, 60, 90].map((d) => `<option value="${d}" ${d === period ? "selected" : ""}>Last ${d} days</option>`).join("") + "</select></label>" : ""}</div>`;
const metric = (label, value, detail = "", cls = "") =>
  `<div class="card metric"><span>${esc(label)}</span><strong>${esc(value)}</strong><small class="${cls}">${esc(detail)}</small></div>`;
const metrics = (arr) => `<div class="metrics">${arr.join("")}</div>`;
const table = (heads, rows, name) =>
  `<div class="table-wrap"><table aria-label="${esc(name)}"><thead><tr>${heads.map((x) => '<th scope="col">' + esc(x) + "</th>").join("")}</tr></thead><tbody>${rows.map((row) => "<tr>" + row.map((c) => "<td>" + c + "</td>").join("") + "</tr>").join("") || '<tr><td colspan="' + heads.length + '">No matching rows</td></tr>'}</tbody></table></div>`;
const bars = (rows, label, value, format = n) => {
  const max = Math.max(1, ...rows.map(value));
  return (
    '<div class="ranking">' +
    rows
      .map(
        (r) =>
          `<div><div class="row-label"><span>${esc(label(r))}</span><strong>${esc(format(value(r)))}</strong></div><progress aria-label="${esc(label(r))}" value="${Math.max(0, value(r))}" max="${max}"></progress></div>`,
      )
      .join("") +
    "</div>"
  );
};
const fmt = (date) =>
  new Date(date + "T00:00:00Z").toLocaleDateString("en-GB", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
const module = (href, name, detail) =>
  `<a class="card module" href="#${href}"><strong>${name}</strong><p>${detail}</p><span class="go">Explore →</span></a>`;
function overview() {
  const x = p(),
    v = x.metrics,
    prior = x.previous.net,
    delta = prior > 0 ? (v.net - prior) / prior : null;
  const max = Math.max(1, ...x.weeks.map((w) => w.net));
  return (
    intro(
      "Executive overview",
      "Sales performance, customers and data-led decisions.",
    ) +
    metrics([
      metric(
        "Net revenue",
        money(v.net),
        delta === null
          ? "No positive prior baseline"
          : (delta >= 0 ? "+" : "") + percent(delta) + " vs previous period",
        delta === null ? "" : delta >= 0 ? "positive" : "negative",
      ),
      metric("Gross sales", money(v.gross), money(v.returns) + " returns"),
      metric("Sale orders", n(v.orders), n(v.units) + " units sold"),
      metric("Active customers", n(v.customers), "Customers with a sale"),
    ]) +
    `<div class="split"><section class="card"><h2>Net revenue by week</h2><p class="card-sub">${fmt(x.start)} – ${fmt(x.end)} (exclusive) · INR</p><div class="chart" role="list" aria-label="Weekly net revenue">${x.weeks.map((w) => `<div class="bar-wrap" role="listitem" aria-label="${fmt(w.date)}: ${money(w.net)}"><div class="bar" title="${fmt(w.date)} · ${money(w.net)}" style="--h:${Math.max(0, (w.net / max) * 100)}%"></div></div>`).join("")}</div><div class="chart-labels"><span>${fmt(x.start)}</span><span>${fmt(x.end)}</span></div></section><section class="card"><h2>Top products</h2><p class="card-sub">Ranked by net revenue</p>${bars(
      x.products.slice(0, 5),
      (r) => r.name,
      (r) => r.net,
      money,
    )}</section></div>` +
    '<div class="split equal"><section class="card"><h2>Customer segments</h2><p class="card-sub">RFM midrank segmentation · selected window</p>' +
    bars(
      x.segments.filter((s) => s.count > 0),
      (r) => r.name,
      (r) => r.count,
    ) +
    '</section><section class="card"><h2>Business signals</h2><p class="card-sub">Rule-based observations, not causal claims</p><div class="stack"><div><h3>Returns exposure</h3><p>' +
    percent(v.gross ? v.returns / v.gross : 0) +
    " of gross sales. Review return-heavy products.</p></div><div><h3>Revenue comparison</h3><p>" +
    (delta === null
      ? "Comparison unavailable."
      : percent(Math.abs(delta)) +
        " " +
        (delta >= 0 ? "higher" : "lower") +
        " net revenue than preceding equal-length window.") +
    "</p></div><div><h3>Retention opportunity</h3><p>" +
    n(m().customers.filter((r) => r.risk >= m().threshold).length) +
    ' customers above the validated churn threshold in the fixed 60-day model cohort.</p></div><a href="#campaigns">Plan a retention audience →</a></div></section></div>' +
    '<div class="grid">' +
    module(
      "customers",
      "Customer intelligence",
      "Inspect individual RFM profiles and search segments.",
    ) +
    module(
      "churn",
      "Churn intelligence",
      "See model probabilities and held-out metrics.",
    ) +
    module(
      "recommendations",
      "Product recommendations",
      "Explore co-purchase ranking and popularity baseline.",
    ) +
    "</div>"
  );
}
function listing(kind) {
  const x = p(),
    all =
      kind === "customers"
        ? x.customers
        : kind === "products"
          ? x.products
          : m().customers;
  const isCustomer = kind === "customers",
    isProduct = kind === "products",
    isRisk = kind === "churn";
  const options = isCustomer
    ? p().segments.map((s) => s.name)
    : isProduct
      ? [...new Set(all.map((r) => r.category))]
      : [];
  const rows = all.filter(
    (r) =>
      (!filter || (isProduct ? r.category : r.segment) === filter) &&
      (!query ||
        Object.values(r).some((v) =>
          String(v).toLowerCase().includes(query.toLowerCase()),
        )),
  );
  if (kind === "value") rows.sort((a, b) => b.predicted - a.predicted);
  const maxPage = Math.max(0, Math.ceil(rows.length / 12) - 1);
  page = Math.min(page, maxPage);
  const visible = rows.slice(page * 12, page * 12 + 12);
  const heads = isCustomer
    ? [
        "Customer",
        "Segment",
        "Recency (days)",
        "Orders",
        "Net revenue",
        "RFM score",
      ]
    : isProduct
      ? [
          "Product",
          "Category",
          "Orders",
          "Units",
          "Gross sales",
          "Returns",
          "Net revenue",
        ]
      : isRisk
        ? ["Customer", "Segment", "Churn probability", "Threshold status"]
        : ["Customer", "Segment", "Historical net", "30-day gross forecast"];
  const cells = visible.map((r) =>
    isCustomer
      ? [
          esc(r.id),
          esc(r.segment),
          n(r.recency),
          n(r.frequency),
          money(r.net),
          `<span class="pill">${r.recency_score}${r.frequency_score}${r.net_score}</span>`,
        ]
      : isProduct
        ? [
            esc(r.name),
            esc(r.category),
            n(r.orders),
            n(r.units),
            money(r.gross),
            money(r.returns),
            money(r.net),
          ]
        : isRisk
          ? [
              esc(r.id),
              esc(r.segment),
              percent(r.risk),
              `<span class="pill ${r.risk >= m().threshold ? "risk" : ""}">${r.risk >= m().threshold ? "Flagged" : "Below threshold"}</span>`,
            ]
          : [esc(r.id), esc(r.segment), money(r.net), money(r.predicted * 100)],
  );
  return `<section class="card"><h2>${isCustomer ? "Customer profiles" : isProduct ? "Product performance" : isRisk ? "Scored customers" : "Customer forecasts"}</h2><p class="card-sub">${n(rows.length)} records · synthetic data</p><div class="table-toolbar"><label>Search<input id="search" type="search" value="${esc(query)}" placeholder="Search records"></label>${options.length ? `<label>${isCustomer ? "Segment" : "Category"}<select id="filter"><option value="">All</option>${options.map((s) => `<option ${s === filter ? "selected" : ""}>${esc(s)}</option>`).join("")}</select></label>` : ""}</div><div id="listing-results">${table(heads, cells, heads[0] + " data")}<div class="pager"><span>Page ${page + 1} of ${maxPage + 1}</span><div><button id="previous" ${page === 0 ? "disabled" : ""}>Previous</button> <button id="next" ${page === maxPage ? "disabled" : ""}>Next</button></div></div></div></section>`;
}
function customers() {
  return (
    intro(
      "Customer intelligence",
      "Recency, frequency and monetary scoring across the selected cohort.",
    ) +
    metrics([
      metric("Active customers", n(p().metrics.customers)),
      metric("Champions", n(p().segments[0].count)),
      metric("Net revenue", money(p().metrics.net)),
      metric("RFM segments", "8", "Midrank scoring"),
    ]) +
    listing("customers")
  );
}
function products() {
  return (
    intro(
      "Product analytics",
      "Explore merchandise performance and returns by category.",
    ) +
    metrics([
      metric("Products", n(p().products.length)),
      metric("Units sold", n(p().metrics.units)),
      metric("Gross sales", money(p().metrics.gross)),
      metric("Returns", money(p().metrics.returns)),
    ]) +
    listing("products")
  );
}
function churn() {
  const c = m().churn;
  return (
    intro(
      "Churn intelligence",
      "Actual offline logistic regression results on synthetic customer histories.",
      false,
    ) +
    metrics([
      metric(
        "Held-out ROC-AUC",
        c.auc.toFixed(3),
        n(c.n) + " held-out customers",
      ),
      metric("Held-out F1", c.f1.toFixed(3)),
      metric(
        "Risk threshold",
        percent(m().threshold),
        "Selected on validation only",
      ),
      metric(
        "Flagged customers",
        n(m().customers.filter((r) => r.risk >= m().threshold).length),
        "Fixed cutoff: 1 Dec 2025",
      ),
    ]) +
    '<p class="model-note">60-day history · 30-day no-sale outcome. Probabilities are not proof of customer abandonment. Synthetic evaluation is not a production performance claim.</p>' +
    listing("churn")
  );
}
function value() {
  const v = m().value;
  return (
    intro(
      "Customer value",
      "Fixed 30-day gross spending forecasts using the project’s ridge model.",
      false,
    ) +
    metrics([
      metric("Mean absolute error", money(v.mae * 100), "Held-out evaluation"),
      metric("Mean baseline MAE", money(v.mean_baseline_mae * 100)),
      metric("Rate baseline MAE", money(v.rate_baseline_mae * 100)),
      metric(
        "Scored customers",
        n(m().customers.length),
        "60-day input history",
      ),
    ]) +
    '<p class="model-note">These are nonnegative 30-day gross spending estimates, not lifetime value, profit or guaranteed revenue.</p>' +
    listing("value")
  );
}
function recommendations() {
  const r = m().recommendations;
  const a = m().affinity[product];
  return (
    intro(
      "Recommendations",
      "Item-item ranking from a separate synthetic basket training fixture.",
      false,
    ) +
    metrics([
      metric("Hit rate @5", percent(r.ranking.hit_rate)),
      metric(
        "Popularity hit rate",
        percent(r.popularity.hit_rate),
        "Held-out baseline",
      ),
      metric("NDCG @5", r.ranking.ndcg.toFixed(3)),
      metric(
        "Evaluation customers",
        n(r.customers),
        n(r.cold_start) + " cold-start customers",
      ),
    ]) +
    `<section class="card"><h2>Product affinity explorer</h2><p class="card-sub">Choose a seed product to inspect ranked candidates; popularity fallback has no affinity score.</p><label class="control">Seed product<select id="product">${m()
      .affinity.map(
        (v, i) =>
          `<option value="${i}" ${i === product ? "selected" : ""}>${esc(v.product)}</option>`,
      )
      .join("")}</select></label>${table(
      ["Rank", "Recommended product", "Mode", "Ranking score"],
      a.related.map((v, i) => [
        n(i + 1),
        esc(v.name),
        esc(v.mode),
        v.score ? v.score.toFixed(3) : "—",
      ]),
      "Product recommendations",
    )}</section>`
  );
}
function campaigns() {
  const x = p(),
    selected =
      x.segments.find((s) => s.name === filter) ||
      x.segments.find((s) => s.count > 0) ||
      x.segments[0];
  return (
    intro(
      "Campaign planning",
      "Build a proposed retention audience from the selected RFM cohort.",
    ) +
    `<div class="split equal"><section class="card"><h2>Audience builder</h2><p class="card-sub">Planning only. No contacts are exported or messages sent.</p><div class="stack"><label class="control">Target segment<select id="audience">${x.segments.map((s) => `<option ${s.name === selected.name ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></label><label class="control">Planned contacts<input id="contacts" type="number" min="0" max="${selected.count}" value="${selected.count}"></label><label class="control">Cost per contact (INR)<input id="cost" type="number" min="0" max="${CAMPAIGN_MAX_COST}" step="0.01" value="${CAMPAIGN_DEFAULT_COST}"></label><p id="budget" role="status"></p></div></section><section class="card"><h2>Audience evidence</h2><p class="card-sub">Selected segment</p>${metric("Eligible customers", n(selected.count))}<div class="spaced">${metric("Historical net revenue", money(selected.net), "Not forecast uplift")}</div></section></div><section class="card"><h2>Audience preview</h2>${table(
      ["Customer", "Recency", "Orders", "Historical net"],
      x.customers
        .filter((r) => r.segment === selected.name)
        .slice(0, 12)
        .map((r) => [esc(r.id), n(r.recency), n(r.frequency), money(r.net)]),
      "Campaign audience",
    )}</section>`
  );
}
function models() {
  let c = m().churn,
    v = m().value,
    r = m().recommendations;
  return (
    intro(
      "Model operations",
      "Held-out evidence, baseline comparison and provenance.",
      false,
    ) +
    `<section class="card"><h2>Model evaluation</h2><p class="card-sub">Offline evaluation · separate chronological validation and test windows for supervised models</p>${table(
      ["Model", "Metric", "Model result", "Baseline", "Test cohort"],
      [
        [
          "Logistic regression",
          "Brier score ↓",
          c.brier.toFixed(3),
          c.baseline_brier.toFixed(3),
          n(c.n),
        ],
        [
          "Ridge regression",
          "MAE ↓",
          money(v.mae * 100),
          money(v.mean_baseline_mae * 100),
          n(v.n),
        ],
        [
          "Item-item ranking",
          "Hit rate @5 ↑",
          percent(r.ranking.hit_rate),
          percent(r.popularity.hit_rate),
          n(r.customers),
        ],
      ],
      "Model evaluation",
    )}</section><div class="grid spaced">${module("churn", "Churn · logistic regression", "Test cutoff 1 Sep 2025, 30-day observed outcome.")}${module("value", "Value · ridge regression", "Same chronology, separate gross-spend labels.")}${module("recommendations", "Ranking · item co-occurrence", "Separate basket fixture. October training, November holdout.")}</div><p class="model-note">The public snapshot contains actual offline model outputs from synthetic data. No new training, live monitoring or production registry activation occurs in the browser.</p>`
  );
}
function architecture() {
  return (
    intro(
      "System architecture",
      "A public, zero-credential demonstration of the private full-stack project.",
      false,
    ) +
    `<section class="card"><h2>Full application</h2><div class="architecture-flow"><div><h3>01 · Ingestion</h3><p>Validated CSV, identity checks, replay safety</p></div><div><h3>02 · PostgreSQL</h3><p>Relational facts, exact financial amounts, scoped reads</p></div><div><h3>03 · FastAPI + ML</h3><p>Bounded queries, model artifacts, authenticated APIs</p></div><div><h3>04 · React</h3><p>Responsive intelligence workspace</p></div></div><h2>Public demo boundary</h2><p>Deterministic Python export → JSON snapshot → static browser dashboard. No database, API credentials, real-world data or external service calls reach the public host. Financial metrics are computed in integer pence and displayed in INR at a fixed illustrative rate of ₹100 per £1. This is not a live exchange-rate feed. Campaign inputs and budgets are denominated directly in INR. RFM uses the full eligible cohort; campaign simulation is local only.</p><div class="spaced"><a href="https://github.com/Manikantakoushik-1/RetailIQ/blob/main/docs/architecture/SYSTEM-DESIGN.md">Full architecture and trade-offs ↗</a></div></section><div class="split equal spaced"><section class="card"><h2>Scale and reliability</h2><p>Private deployment includes Docker, request IDs, pool limits, bounded inference and failure recovery. A million-user production deployment has not been demonstrated; horizontal scaling and caching are design targets.</p></section><section class="card"><h2>Evidence and reproducibility</h2><p>All public values are generated from synthetic inputs with the repository's algorithms and deterministic seed. The static demo intentionally excludes actual imports, registry mutation and protected APIs.</p><a href="https://github.com/Manikantakoushik-1/RetailIQ">Source, tests and CI ↗</a></section></div>`
  );
}
const screens = {
  overview,
  customers,
  products,
  churn,
  value,
  recommendations,
  campaigns,
  models,
  architecture,
};
function budget() {
  const a = document.querySelector("#contacts"),
    b = document.querySelector("#cost"),
    output = document.querySelector("#budget");
  if (!a || !b) return;
  const count = a.valueAsNumber,
    cost = b.valueAsNumber;
  output.textContent =
    Number.isInteger(count) &&
    count >= 0 &&
    count <= Number(a.max) &&
    Number.isFinite(cost) &&
    cost >= 0 &&
    cost <= CAMPAIGN_MAX_COST
      ? "Estimated budget: " + rupeeBudget.format(count * cost)
      : "Enter contacts within the eligible audience and a valid unit cost.";
}
function bind() {
  const el = (id) => document.querySelector("#" + id);
  el("period")?.addEventListener("change", (e) => {
    period = Number(e.target.value);
    page = 0;
    query = "";
    filter = "";
    render();
  });
  el("filter")?.addEventListener("change", (e) => {
    filter = e.target.value;
    page = 0;
    render();
  });
  el("search")?.addEventListener("input", (e) => {
    query = e.target.value;
    page = 0;
    const pos = e.target.selectionStart;
    render();
    el("search").focus();
    try {
      el("search").setSelectionRange(pos, pos);
    } catch {}
  });
  el("previous")?.addEventListener("click", () => {
    page--;
    render();
    (el("previous").disabled ? el("next") : el("previous")).focus();
  });
  el("next")?.addEventListener("click", () => {
    page++;
    render();
    (el("next").disabled ? el("previous") : el("next")).focus();
  });
  el("product")?.addEventListener("change", (e) => {
    product = Number(e.target.value);
    render();
    el("product").focus();
  });
  el("audience")?.addEventListener("change", (e) => {
    filter = e.target.value;
    render();
    el("audience").focus();
  });
  el("contacts")?.addEventListener("input", budget);
  el("cost")?.addEventListener("input", budget);
  budget();
}
function render() {
  const current = route();
  document.querySelector("#breadcrumb").textContent = titles[current];
  for (const a of document.querySelectorAll("nav a"))
    a.hash === "#" + current
      ? a.setAttribute("aria-current", "page")
      : a.removeAttribute("aria-current");
  content.innerHTML = screens[current]();
  bind();
}
document.querySelector(".skip").addEventListener("click", (event) => {
  event.preventDefault();
  document.querySelector("#main").focus();
});
window.addEventListener("hashchange", () => {
  if (!data) return;
  page = 0;
  query = "";
  filter = "";
  render();
  document.querySelector("#main").focus();
});
document.querySelector("#theme").addEventListener("click", (e) => {
  const light = document.documentElement.dataset.theme !== "light";
  document.documentElement.dataset.theme = light ? "light" : "dark";
  e.currentTarget.textContent = light ? "Dark mode" : "Light mode";
});
async function load() {
  try {
    const response = await fetch("./snapshot.json");
    if (!response.ok) throw Error("unavailable");
    const payload = await response.json();
    if (
      payload.version !== 1 ||
      payload.data_kind !== "synthetic" ||
      payload.currency !== "GBP" ||
      payload.periods.length !== 3 ||
      !payload.models.customers.length
    )
      throw Error("invalid snapshot");
    data = payload;
    render();
  } catch {
    content.innerHTML =
      '<div class="card error"><h1>Demo data unavailable</h1><p>The public snapshot could not be loaded. Try again, or explore the project source.</p><button id="retry">Retry</button></div>';
    document.querySelector("#retry").addEventListener("click", load);
  }
}
load();
