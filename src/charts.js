/* 图表数据归一化：把 JSON / CSV / 记录数组转换成 Chart.js 的 {labels, datasets}。 */

export const CHART_TYPES = ['bar', 'line', 'pie', 'doughnut', 'radar', 'polarArea', 'scatter', 'bubble'];

const PREFERRED_LABEL_KEYS = ['label', 'name', 'category', 'x', 'date', 'time'];

function isNumeric(value) {
  if (value === '' || value === null || value === undefined) return false;
  return Number.isFinite(Number(value));
}

/** 解析 CSV / TSV（支持引号、逗号与换行） */
export function parseDelimited(text, delimiter = ',') {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const src = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 1; } else { quoted = false; }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === delimiter) { row.push(field); field = ''; continue; }
    if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    if (ch === '\r') continue;
    field += ch;
  }
  row.push(field);
  rows.push(row);
  return rows
    .map((r) => r.map((c) => String(c ?? '').trim()))
    .filter((r) => r.some((c) => c !== ''));
}

/** 记录数组 → Chart.js data */
export function recordsToChart(records) {
  const list = Array.isArray(records) ? records.filter((r) => r && typeof r === 'object' && !Array.isArray(r)) : [];
  if (!list.length) return { labels: [], datasets: [] };
  const keys = [...new Set(list.flatMap((r) => Object.keys(r)))];
  if (!keys.length) return { labels: [], datasets: [] };

  const labelKey = PREFERRED_LABEL_KEYS.find((k) => keys.some((key) => key.toLowerCase() === k))
    || keys.find((k) => list.some((r) => r[k] !== '' && r[k] != null && !isNumeric(r[k])));
  const numericKeys = keys.filter((k) => k !== labelKey && list.some((r) => isNumeric(r[k])));
  if (!numericKeys.length) return { labels: [], datasets: [] };

  // 只有一列数值时用序号作为标签
  if (keys.length === 1 && numericKeys.length === 1) {
    return {
      labels: list.map((_, i) => String(i + 1)),
      datasets: [{ label: numericKeys[0], data: list.map((r) => Number(r[numericKeys[0]])) }],
    };
  }

  const key = labelKey || keys[0];
  return {
    labels: list.map((r) => String(r[key] ?? '')),
    datasets: numericKeys.map((k) => ({
      label: k,
      data: list.map((r) => (isNumeric(r[k]) ? Number(r[k]) : null)),
    })),
  };
}

/** 表格行（首行为表头）→ Chart.js data */
export function rowsToChart(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return { labels: [], datasets: [] };
  const header = list[0].map((h, i) => h || `列${i + 1}`);
  const records = list.slice(1).map((row) => {
    const obj = {};
    header.forEach((h, i) => { obj[h] = row[i] ?? ''; });
    return obj;
  });
  return recordsToChart(records);
}

function fromSeries(cfg, type) {
  const series = Array.isArray(cfg.series) ? cfg.series : [];
  return {
    type: cfg.type || type,
    title: cfg.title,
    options: cfg.options || {},
    data: {
      labels: Array.isArray(cfg.labels) ? cfg.labels : [],
      datasets: series.map((s) => ({
        label: String(s?.label ?? s?.name ?? ''),
        data: Array.isArray(s?.data) ? s.data : [],
      })),
    },
  };
}

/** 归一化任意图表输入；type 为默认图表类型 */
export function normalizeChart(input, { type = 'bar' } = {}) {
  let cfg = input;
  if (typeof cfg === 'string') {
    try { cfg = JSON.parse(cfg); } catch { throw new Error('图表数据不是合法 JSON'); }
  }
  if (Array.isArray(cfg)) {
    return { type, data: recordsToChart(cfg), options: {} };
  }
  if (!cfg || typeof cfg !== 'object') throw new Error('图表数据格式不正确');

  if (cfg.data && Array.isArray(cfg.data.datasets) && Array.isArray(cfg.data.labels)) {
    return { type: cfg.type || type, title: cfg.title, options: cfg.options || {}, data: cfg.data };
  }
  if (Array.isArray(cfg.data)) {
    return { type: cfg.type || type, title: cfg.title, options: cfg.options || {}, data: recordsToChart(cfg.data) };
  }
  if (Array.isArray(cfg.labels) && Array.isArray(cfg.datasets)) {
    return { type: cfg.type || type, title: cfg.title, options: cfg.options || {}, data: { labels: cfg.labels, datasets: cfg.datasets } };
  }
  if (Array.isArray(cfg.series)) return fromSeries(cfg, type);
  throw new Error('无法识别图表数据；请提供 {labels,datasets}、记录数组或 series 数组');
}

/** 从 workspace 文件内容读取图表配置；ext 为小写扩展名（含点） */
export function chartFromFile(text, ext, { type = 'bar' } = {}) {
  const lower = String(ext || '').toLowerCase();
  if (lower === '.json') return normalizeChart(text, { type });
  if (lower === '.csv' || lower === '.tsv') {
    return {
      type,
      data: rowsToChart(parseDelimited(text, lower === '.tsv' ? '\t' : ',')),
      options: {},
    };
  }
  throw new Error(`不支持的图表文件类型：${ext || '(无扩展名)'}，请使用 .json / .csv / .tsv`);
}
