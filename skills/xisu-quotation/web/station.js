'use strict';

const form = document.getElementById('station-form');
const message = document.getElementById('station-message');
const untaxed = document.getElementById('station-untaxed');
const taxed = document.getElementById('station-taxed');
const untaxedTotal = document.getElementById('station-untaxed-total');
const total = document.getElementById('station-total');
const heading = document.getElementById('station-quote-heading');
const layoutResult = document.getElementById('station-layout-result');
const layoutStatus = document.getElementById('station-layout-status');
const formError = document.getElementById('station-form-error');
const results = document.getElementById('station-results');
const costDetails = document.getElementById('station-cost-details');
const profitSection = document.getElementById('station-profit');
const copyActions = document.getElementById('station-copy-actions');
const copyStatus = document.getElementById('station-copy-status');
const progress = document.getElementById('station-progress');
const progressLabel = document.getElementById('station-progress-label');
const orderRow = document.getElementById('station-order-row');
const yieldSection = document.getElementById('station-yield');
const weightPrices = document.getElementById('station-weight-prices');
const copyButton = document.getElementById('station-copy-quote');
const materialChoice = form.elements.materialChoice;
const catalog = new Map();
const materialHint = document.getElementById('station-material-hint');
const yieldCheck = document.getElementById('station-yield-check');
const keepPercent = document.getElementById('station-keep-percent');
const useRatio = document.getElementById('station-use-ratio');
const yieldEstimate = document.getElementById('station-yield-estimate');
const draftStatus = document.getElementById('station-draft-status');
const draftKey = 'xisu.station.draft.v1';
const weightRate = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 8, useGrouping: false });
const formatAmount = new Intl.NumberFormat('zh-CN', {minimumFractionDigits:2, maximumFractionDigits:2});
const formatDimension = new Intl.NumberFormat('zh-CN', {maximumFractionDigits:3, useGrouping:false});
const money = value => '¥ ' + formatAmount.format(value);
let revision = 0;
let currentQuote = null;
let confirmedPercent = null;
let previewTimer;
let catalogFailed = false;
let priceTableSource = '';
let regularMoldLengthMm = 600;
let previousMaterialChoice = '';

function addFields(id, specs) {
  const root = document.getElementById(id);
  for (const [name, caption, unit, group, placeholder] of specs) {
    const label = document.createElement('label');
    label.className = 'field';
    if (group) label.dataset.group = group;
    const title = document.createElement('span');
    title.textContent = caption;
    const entry = document.createElement('span');
    entry.className = 'station-entry';
    const input = document.createElement('input');
    input.name = name;
    input.inputMode = ['quantity', 'cavities', 'boxCapacity', 'layoutAlongLength', 'layoutAlongWidth'].includes(name) ? 'numeric' : 'decimal';
    input.autocomplete = 'off';
    input.required = id !== 'station-extra' && !['sellingPrice','offerTaxedUnit','purchaseWeightKg'].includes(name);
    if (placeholder) input.placeholder = placeholder;
    entry.append(input);
    if (unit) {
      const suffix = document.createElement('span');
      suffix.className = 'station-unit';
      suffix.textContent = unit;
      entry.append(suffix);
    }
    label.append(title, entry);
    root.append(label);
  }
}
addFields('station-production', [
  ['cavities', '每模件数', '件/模', 'cavities'],
  ['sheetLengthMm', '拉片长', 'mm', 'actual'], ['sheetWidthMm', '拉片宽', 'mm', 'actual'],
  ['thicknessMm', '原片厚度', 'mm', 'sheet'], ['density', '原片比重', 'g/cm³', 'sheet'],
  ['pieceWeight', '成品单件克重', 'g', 'weight'], ['yieldPercent', '成品率', '%', 'yield'],
  ['pieceAreaCm2', '单件裁切投影面积', 'cm²', 'projection'],
]);
addFields('station-capacity', [
  ['quantity', '订单数量', '件'], ['cycleSeconds', '生产节拍', '秒/模'], ['shiftHours', '每班有效工时', '小时'],
]);
addFields('station-layout-size', [
  ['productLengthMm', '单件外部长', 'mm'], ['productWidthMm', '单件外部宽', 'mm'],
  ['gapMm', '产品间净距', 'mm'], ['edgeMm', '模具每边留量', 'mm'],
]);
addFields('station-layout-options', [
  ['layoutAlongLength', '模具长向件数', '件', 'layoutManual'], ['layoutAlongWidth', '模具宽向件数', '件', 'layoutManual'],
  ['preferredMoldLengthMm', '自定模具长度上限', 'mm', 'layoutCustom'],
]);
addFields('station-costs', [
  ['materialPrice', '实际原料价', '元/kg', 'manualPrice'],
  ['purchaseWeightKg', '本批采购量', 'kg', 'batch', '选填，可合并多单'],
  ['scrapPrice', '废料回收价', '元/kg', null, '无收入填 0'],
  ['shiftCost', '生产费用', '元/班'], ['taxPercent', '税点', '%', null, '未税填 0'],
  ['sellingPrice', '客户出价（含税）', '元/件', null, '测算利润'],
  ['offerTaxedUnit', '我方对客价（含税）', '元/件', null, '用于对外报价'],
]);
addFields('station-extra', [
  ['loadingCost', '整单装运费', '元', null, '留空未计'],
  ['boxCapacity', '每箱件数', '件'], ['boxPrice', '纸箱价', '元/箱'],
  ['moldCost', '整单模具费', '元'], ['otherCost', '整单其他费用', '元'],
  ['targetProfit', '整单目标加价', '元', 'orderProfit', '留空按保本价'],
  ['targetProfitPerShift', '每班目标净利', '元/班', 'shiftProfit', '留空按保本价'],
]);

function clearQuote(text) {
  currentQuote = null;
  heading.textContent = '整单报价';
  untaxed.textContent = '—';
  taxed.textContent = '—';
  untaxedTotal.textContent = '¥ —';
  total.textContent = '¥ —';
  message.textContent = text;
  orderRow.hidden = true;
  document.getElementById('station-run-row').hidden = true;
  weightPrices.hidden = true;
  yieldSection.hidden = true;
  costDetails.hidden = true;
  profitSection.hidden = true;
  copyActions.hidden = true;
  copyButton.disabled = true;
  copyButton.textContent = '复制对客报价';
  copyStatus.textContent = '';
}

function updateFields() {
  const source = form.elements.sourceMode.value;
  const sheet = source !== 'weight';
  const layout = source === 'layout';
  const autoLayout = layout && form.elements.layoutMethod.value === 'auto';
  const basis = form.elements.yieldBasis.value;
  const densityField = form.elements.density;
  const tableDensity = catalog.get(materialChoice.value)?.density;
  const hasTableDensity = Number.isFinite(tableDensity);
  densityField.required = !hasTableDensity;
  densityField.placeholder = hasTableDensity ? `${tableDensity}（表内）` : '填写比重';
  const visible = { sheet, layout, actual: sheet && !layout, cavities: !layout,
    manualPrice: !materialChoice.value, batch: !!catalog.get(materialChoice.value)?.allowsPurchaseWeight,
    orderProfit: form.elements.profitMode.value === 'order', shiftProfit: form.elements.profitMode.value === 'shift',
    layoutManual: layout && form.elements.layoutMethod.value === 'manual',
    layoutAuto: autoLayout,
    layoutCustom: autoLayout && form.elements.layoutSize.value === 'custom',
    weight: !sheet || basis === 'measured', yield: !sheet || basis === 'provided', projection: sheet && basis === 'projection' };
  for (const group of form.querySelectorAll('[data-group]')) group.hidden = !visible[group.dataset.group];
  for (const field of form.querySelectorAll('input, select')) {
    field.disabled = !!field.closest('[hidden]');
  }
  const required = Array.from(form.querySelectorAll('input:required:enabled'));
  const filled = required.filter(input => input.value.trim() !== '').length;
  progress.max = required.length;
  progress.value = filled;
  progressLabel.textContent = `必填项 ${filled} / ${required.length}`;
  const ambiguous = ambiguousYield();
  yieldCheck.hidden = ambiguous === null;
  if (ambiguous !== null) {
    keepPercent.textContent = `按 ${ambiguous}%`;
    useRatio.textContent = `按 ${asPercent(ambiguous)}%`;
  }
}

function ambiguousYield() {
  const field = form.elements.yieldPercent;
  const value = Number(field.value);
  return !field.disabled && value > 0 && value <= 1 && value !== confirmedPercent ? value : null;
}
const asPercent = ratio => Number((ratio * 100).toPrecision(12));

function orderInputs(report = true, layoutOnly = false) {
  const order = Object.fromEntries(new FormData(form));
  delete order.productName;
  if (order.materialChoice && !layoutOnly) {
    const material = catalog.get(order.materialChoice);
    if (!material) throw new Error('当前材料表没有这个选项，请重新选择采购材料。');
    order.material = material.material;
    order.color = material.color;
  }
  delete order.materialChoice;
  delete order.profitMode;
  if (order.yieldPercent && confirmedPercent === Number(order.yieldPercent)) order.confirmedYieldPercent = confirmedPercent;
  order.mode = order.sourceMode === 'weight' ? 'weight' : 'sheet';
  if (order.mode === 'sheet') order.sheetSource = order.sourceMode;
  delete order.sourceMode;
  if (order.sheetSource === 'layout') {
    for (const name of ['maxMoldLengthMm', 'maxMoldWidthMm']) {
      const field = form.elements[name];
      if (!field.validity.valid) {
        if (report) { field.closest('details').open = true; field.reportValidity(); }
        throw new Error(`请核对模具范围，本台设备最大长 ${form.elements.maxMoldLengthMm.max} mm、宽 ${form.elements.maxMoldWidthMm.max} mm。`);
      }
    }
    if (order.layoutSize === 'regular') order.preferredMoldLengthMm = regularMoldLengthMm;
    if (order.layoutSize === 'custom' && !order.preferredMoldLengthMm.trim()) throw new Error('请填写自定模具长度上限。');
  }
  delete order.layoutSize;
  return order;
}

function moldPlan(layout) {
  const figure = document.createElement('figure');
  figure.className = 'station-plan';
  const canvas = document.createElement('canvas');
  const width = 224, height = 148;
  canvas.width = width * 2;
  canvas.height = height * 2;
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  const caption = document.createElement('figcaption');
  caption.textContent = '模穴外廓示意 · 水平为长向';
  figure.append(canvas, caption);
  if (!ctx) return figure;
  ctx.scale(2, 2);

  const scale = Math.min((width - 18) / layout.moldLengthMm, (height - 14) / layout.moldWidthMm);
  const moldW = layout.moldLengthMm * scale;
  const moldH = layout.moldWidthMm * scale;
  const x = (width - moldW) / 2;
  const y = (height - moldH) / 2;
  const edge = Number(form.elements.edgeMm.value) * scale;
  const gap = Number(form.elements.gapMm.value) * scale;
  const innerW = Math.max(0, moldW - 2 * edge);
  const innerH = Math.max(0, moldH - 2 * edge);
  ctx.fillStyle = '#fbfdff';
  ctx.fillRect(x, y, moldW, moldH);
  ctx.fillStyle = '#83b9eb';
  ctx.fillRect(x + edge, y + edge, innerW, innerH);
  ctx.fillStyle = '#fbfdff';
  const pitchX = (innerW + gap) / layout.alongLength;
  const pitchY = (innerH + gap) / layout.alongWidth;
  // Gaps below display resolution blend into the occupied area.
  if (pitchX >= 1) {
    for (let col = 1; col < layout.alongLength; col++) {
      ctx.fillRect(x + edge + col * pitchX - gap, y + edge, Math.max(0.55, gap), innerH);
    }
  }
  if (pitchY >= 1) {
    for (let row = 1; row < layout.alongWidth; row++) {
      ctx.fillRect(x + edge, y + edge + row * pitchY - gap, innerW, Math.max(0.55, gap));
    }
  }
  ctx.strokeStyle = '#2a5b8a';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(x, y, moldW, moldH);
  return figure;
}

function showLayout(layout, quote) {
  const size = (length, width) => `${formatDimension.format(length)} × ${formatDimension.format(width)} mm`;
  const geometry = layout || quote;
  const items = [['每模穴数', `${geometry.cavities} 穴`]];
  if (layout) {
    items[0].push(`${layout.alongLength} × ${layout.alongWidth} 排${layout.rotated ? ' · 旋转 90°' : ''}`);
    items.push(['模具尺寸', size(layout.moldLengthMm, layout.moldWidthMm)]);
  }
  items.push([layout ? '拉片尺寸' : '实际拉片', size(geometry.sheetLengthMm, geometry.sheetWidthMm)]);
  layoutResult.replaceChildren();
  if (layout) layoutResult.append(moldPlan(layout));
  const list = document.createElement('dl');
  for (const [label, value, description] of items) {
    const item = document.createElement('div');
    const caption = document.createElement('dt');
    caption.textContent = label;
    const amount = document.createElement('dd');
    amount.textContent = value;
    item.append(caption, amount);
    if (description) {
      const note = document.createElement('small');
      note.textContent = description;
      amount.append(note);
    }
    list.append(item);
  }
  layoutResult.append(list);
  layoutResult.hidden = false;
}

function feedback(element, text = '', error = false) {
  element.textContent = text;
  element.hidden = !text;
  element.toggleAttribute('data-error', error);
}

function showRows(id, rows) {
  const parent = document.getElementById(id);
  parent.replaceChildren();
  for (const [label, value] of rows) {
    const row = document.createElement('div');
    row.className = 'summary-row';
    const caption = document.createElement('span');
    const amount = document.createElement('strong');
    caption.textContent = label;
    amount.textContent = value;
    row.append(caption, amount);
    parent.append(row);
  }
}

async function calculate(endpoint, order) {
  const response = await fetch('/api/' + endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(order),
  });
  if (response.status === 401) {
    location.reload();
    throw new Error('登录已失效，请重新进入报价台。');
  }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || '计算失败，请核对输入。');
  return result;
}

function procurementNote(result) {
  const buy = result.procurement;
  const enteredBatch = buy.weightSource === 'actual';
  const purchaseKg = buy.weightText ?? String(buy.weightKg);
  const inputKg = enteredBatch ? formatDimension.format(result.inputKg) : purchaseKg;
  const basis = enteredBatch ? '按本批采购 ' + purchaseKg + ' kg 定价' : '按本单投料定价';
  let density = '';
  if (result.density != null) {
    density = (result.densitySource === 'manual' ? '手填比重 ' : '材料表比重 ') + result.density;
    if (result.tableDensity != null && result.tableDensity !== result.density) density += `（表内 ${result.tableDensity}）`;
  }
  return ['本单投料 ' + inputKg + ' kg', basis, buy.tier, weightRate.format(buy.pricePerKg) + ' 元/kg',
    density, priceTableSource].filter(Boolean).join(' · ');
}

function schedulePreview() {
  clearTimeout(previewTimer);
  const small = ambiguousYield();
  const named = !!materialChoice.value;
  feedback(materialHint, named ? '填写用料规格和订单数量后显示采购价。' : catalogFailed ? '材料表未载入，可手填实际采购价。' : '');
  yieldEstimate.textContent = small === null ? '' : '填齐用料规格和订单数量，可比较两种投料量。';
  if (small === null && !named) return;
  const current = revision;
  previewTimer = setTimeout(async () => {
    try {
      const order = orderInputs(false);
      if (small !== null) {
        const choices = [small, asPercent(small)];
        const sizes = await Promise.all(choices.map(percent => calculate('station-material', {
          ...order, yieldPercent: percent, confirmedYieldPercent: percent,
        })));
        if (current === revision) yieldEstimate.textContent = choices.map((percent, i) =>
          percent + '% 投料 ' + formatDimension.format(sizes[i].inputKg) + ' kg').join(' ／ ');
      } else {
        const preview = await calculate('station-material', order);
        if (current === revision) feedback(materialHint, procurementNote(preview));
      }
    } catch (error) {
      if (current === revision && named) feedback(materialHint, error.message, true);
    }
  }, 180);
}

function saveDraft(calculated = null) {
  const values = {};
  for (const field of form.elements) {
    if (field.name && (field.type !== 'radio' || field.checked)) values[field.name] = field.value;
  }
  try {
    localStorage.setItem(draftKey, JSON.stringify({ version: 2, values, calculated, confirmedPercent,
      extraOpen: document.getElementById('station-extra').closest('details').open }));
    draftStatus.textContent = '草稿已存本机';
  } catch { draftStatus.textContent = '当前浏览器无法保存草稿'; }
}

function restoreDraft() {
  let draft;
  try {
    const saved = localStorage.getItem(draftKey);
    if (!saved) return null;
    draft = JSON.parse(saved);
  } catch { draftStatus.textContent = '本机草稿无法读取'; return null; }
  if (![1, 2].includes(draft?.version) || !draft.values || typeof draft.values !== 'object') return null;
  if (typeof draft.values.materialChoice === 'string' && draft.values.materialChoice) {
    materialChoice.add(new Option('正在核对已选材料', draft.values.materialChoice));
  }
  for (const field of form.elements) {
    if (!field.name || !Object.hasOwn(draft.values, field.name)) continue;
    const value = draft.values[field.name];
    if (typeof value !== 'string') continue;
    if (field.type === 'radio') {
      if (field.value === value) field.checked = true;
    } else if (field.tagName !== 'SELECT' || Array.from(field.options).some(option => option.value === value)) {
      field.value = value;
    }
  }
  if (typeof draft.confirmedPercent === 'number' && draft.confirmedPercent === Number(form.elements.yieldPercent.value)) {
    confirmedPercent = draft.confirmedPercent;
  }
  document.getElementById('station-extra').closest('details').open = draft.extraOpen === true;
  draftStatus.textContent = '已恢复本机草稿';
  return draft;
}

async function loadMaterials(savedValues) {
  try {
    const response = await fetch('/api/options?view=station');
    if (response.status === 401) { location.reload(); return; }
    if (!response.ok) throw new Error();
    const { variants, priceTableSource: source, stationDevice } = await response.json();
    priceTableSource = source || '';
    if (stationDevice) {
      regularMoldLengthMm = stationDevice.regularMoldLengthMm;
      form.elements.layoutSize.querySelector('[value="regular"]').textContent = `常规版（长 ≤ ${regularMoldLengthMm} mm）`;
      for (const name of ['maxMoldLengthMm', 'maxMoldWidthMm']) {
        const field = form.elements[name];
        const value = field.value;
        const keepValue = Object.hasOwn(savedValues, name) || value !== field.defaultValue;
        field.max = String(stationDevice[name]);
        field.defaultValue = field.max;
        field.value = keepValue ? value : field.defaultValue;
      }
    }
    const selected = materialChoice.value;
    const options = [materialChoice.options[0]];
    for (const variant of variants) {
      if (variant.material.includes('植绒') || variant.material === '植布') continue;
      catalog.set(variant.variantId, variant);
      options.push(new Option(variant.label, variant.variantId));
    }
    if (selected && !catalog.has(selected)) options.push(new Option('原材料选项已停用，请重选', selected));
    materialChoice.replaceChildren(...options);
    materialChoice.value = selected;
  } catch {
    catalogFailed = true;
    if (materialChoice.value) materialChoice.selectedOptions[0].textContent = '原材料表未载入，请刷新重试';
  }
}

form.addEventListener('input', event => {
  revision++;
  if (event.target.name === 'yieldPercent') confirmedPercent = null;
  if (event.target === materialChoice && materialChoice.value !== previousMaterialChoice) {
    form.elements.purchaseWeightKg.value = '';
    if (previousMaterialChoice) form.elements.density.value = '';
    previousMaterialChoice = materialChoice.value;
  }
  updateFields();
  clearQuote('填写必填项后，点击「计算报价」。');
  feedback(formError);
  if (event.target.closest('.station-layout-controls') ||
    ['sourceMode', 'sheetLengthMm', 'sheetWidthMm', 'cavities'].includes(event.target.name)) {
    layoutResult.hidden = true;
  }
  feedback(layoutStatus);
  saveDraft();
  schedulePreview();
});

function chooseYield(useFraction) {
  const small = ambiguousYield();
  if (small === null) return;
  confirmedPercent = useFraction ? asPercent(small) : small;
  form.elements.yieldPercent.value = String(confirmedPercent);
  form.dispatchEvent(new Event('input', { bubbles: true }));
  form.elements.yieldPercent.focus({preventScroll:true});
}
keepPercent.addEventListener('click', () => chooseYield(false));
useRatio.addEventListener('click', () => chooseYield(true));

async function previewLayout(restoring = false) {
  const current = ++revision;
  layoutResult.hidden = true;
  feedback(layoutStatus, '正在排模…');
  try {
    const inputs = orderInputs(true, true);
    const fields = ['productLengthMm','productWidthMm','gapMm','edgeMm','layoutMethod','layoutOrientation',
      'layoutAlongLength','layoutAlongWidth','maxMoldLengthMm','maxMoldWidthMm','preferredMoldLengthMm'];
    const result = await calculate('station-layout', Object.fromEntries(fields.filter(field => field in inputs).map(field => [field, inputs[field]])));
    if (current !== revision) return;
    showLayout(result);
    feedback(layoutStatus);
    if (!restoring && !currentQuote) saveDraft('layout');
  } catch (error) {
    if (current === revision) feedback(layoutStatus, error.message, true);
  }
}
document.getElementById('station-preview-layout').addEventListener('click', () => previewLayout());

async function calculateQuote(restoring = false) {
  const current = ++revision;
  clearQuote('正在计算…');
  feedback(formError);
  try {
    if (ambiguousYield() !== null) {
      if (!restoring) keepPercent.focus();
      schedulePreview();
      throw new Error('请先选择本次采用的成品率。');
    }
    const order = orderInputs();
    const productName = form.elements.productName.value.trim();
    const quote = await calculate('station-quote', order);
    if (current !== revision) return;
    currentQuote = { quote, order, productName };
    heading.textContent = quote.quoteBasis === 'target' ? '内部目标价' : '内部保本价';
    untaxed.textContent = quote.untaxedUnitPrice.toFixed(4);
    taxed.textContent = quote.taxedUnitPrice.toFixed(4);
    untaxedTotal.textContent = money(quote.untaxedTotal);
    total.textContent = money(quote.taxedTotal);
    document.getElementById('station-order-count').textContent = `${quote.quantity.toLocaleString('zh-CN')} 件`;
    orderRow.hidden = false;
    const qcount = value => value.toLocaleString('zh-CN');
    document.getElementById('station-run-count').textContent = qcount(quote.cycles) + ' 模 · ' + qcount(quote.producedQuantity) + ' 件（多产 ' + qcount(quote.surplusQuantity) + ' 件）';
    document.getElementById('station-run-row').hidden = false;
    const rates = quote.weightPrices;
    [rates.untaxedPerKg, rates.taxedPerKg, rates.untaxedPerG, rates.taxedPerG].forEach((rate,i) => {
      weightPrices.querySelectorAll('td')[i].textContent = weightRate.format(rate);
    });
    weightPrices.hidden = false;
    if (quote.procurement) feedback(materialHint, procurementNote(quote));
    document.getElementById('station-yield-percent').textContent = `成品率 ${formatDimension.format(quote.yieldPercent)}%`;
    document.getElementById('station-good-kg').textContent = `${quote.goodKg.toFixed(2)} kg`;
    document.getElementById('station-scrap-kg').textContent = `${quote.scrapKg.toFixed(2)} kg`;
    yieldSection.style.setProperty('--good-share', quote.yieldPercent + '%');
    yieldSection.hidden = false;
    const roundedKg = quote.inputKg.toFixed(2);
    const pricedKg = quote.procurement?.weightSource === 'estimated' ? quote.procurement.weightText : null;
    const inputKg = pricedKg && Number(pricedKg) !== Number(roundedKg) ? pricedKg : roundedKg;
    message.textContent = `预计投料 ${inputKg} kg。` +
      (quote.loadingIncluded ? '' : '未计装运费。');
    if (quote.layout || quote.sheetSource === 'actual') showLayout(quote.layout, quote);
    const costs = quote.costs;
    const packing = quote.packing;
    const capacity = Number.isSafeInteger(quote.cyclesPerShift) ? qcount(quote.cyclesPerShift) + ' 模 · ' : '';
    showRows('station-cost-result', [
      ['废料重量', `${quote.scrapKg.toFixed(2)} kg`], ['每班产能', `${capacity}${qcount(quote.piecesPerShift)} 件`],
      ['计费班次', `${quote.chargedShifts.toFixed(2)} 班`], ['原料采购', money(costs.materialPurchase)],
      ['废料回收收入', money(costs.scrapRevenue)], ['材料净成本', money(costs.materialNet)],
      ['班费', money(costs.production)],
      ...(packing ? [['订单装箱', `${qcount(packing.boxes)} 箱 · 满箱 ${qcount(packing.capacity)} 件${packing.tailPieces ? ' · 尾箱 ' + qcount(packing.tailPieces) + ' 件' : ''}`]] : []),
      ['纸箱费', money(costs.packaging)], ['装运费', costs.loading === null ? '未计' : money(costs.loading)],
      ['模具费', money(costs.mold)], ['其他费用', money(costs.other)], ['整单成本', money(costs.total)],
      ...(quote.targetProfitPerShift === null ? [] : [['每班目标净利', money(quote.targetProfitPerShift)]]),
      ...(quote.targetProfit > 0 ? [['整单目标净利', money(quote.targetProfit)]] : []),
    ]);
    costDetails.hidden = false;
    if (quote.sale) {
      profitSection.querySelector('h3').textContent = '按客户含税出价 ' + Number(order.sellingPrice) + ' 元/件测算利润';
      showRows('station-profit-result', [
        ['未税销售收入', money(quote.sale.untaxedRevenue)],
        ['材料毛利', money(quote.sale.materialGrossProfit)],
        [quote.loadingIncluded ? '整单净利润' : '未扣装运费的整单利润', money(quote.sale.netProfit)],
        ['折合每计费班利润', money(quote.sale.netProfitPerShift)],
      ]);
      profitSection.hidden = false;
    }
    copyActions.hidden = false;
    const offer = quote.customerQuote;
    document.getElementById('station-offer-summary').textContent = offer
      ? '我方对客含税总额 ' + money(offer.taxedTotal)
      : '填写「我方对客价」后可复制给客户。';
    const offerProfit = document.getElementById('station-offer-profit');
    const net = quote.offerNetProfit;
    offerProfit.hidden = !offer || !Number.isFinite(net);
    if (!offerProfit.hidden) {
      const loss = net <= -0.005;
      const outcome = Math.abs(net) < 0.005 ? '持平' : (loss ? '亏损 ' : '盈利 ') + money(Math.abs(net));
      offerProfit.textContent = '按我方报价，整单预计' + outcome + (quote.loadingIncluded ? '' : '（未计装运费）');
      offerProfit.classList.toggle('is-loss', loss);
    }
    copyButton.disabled = !offer;
    if (offer) copyButton.textContent = '复制对客报价 · ' + offer.taxedUnitPrice.toFixed(4) + ' 元/件';
    if (restoring) draftStatus.textContent = '已恢复草稿并重新计价';
    else saveDraft('quote');
    if (!restoring && matchMedia('(max-width: 760px)').matches) {
      results.focus({preventScroll:true});
      results.scrollIntoView({block:'start'});
    }
  } catch (error) {
    if (current === revision) {
      clearQuote('请核对所填资料。');
      feedback(formError, error.message, true);
    }
  }
}
form.addEventListener('submit', event => { event.preventDefault(); calculateQuote(); });
copyButton.addEventListener('click', async () => {
  const snapshot = currentQuote;
  if (!snapshot?.quote.customerQuote) return;
  const { quote, order, productName } = snapshot;
  const offer = quote.customerQuote;
  const text = [
    '工位机吸塑参考报价',
    productName && `品名或货号 ${productName}`,
    quote.procurement && `材料 ${quote.procurement.material} · ${quote.procurement.color}`,
    quote.layout && `成品外形 ${order.productLengthMm} × ${order.productWidthMm} mm`,
    quote.sheetSource && `原片厚度 ${order.thicknessMm} mm`,
    (!quote.sheetSource || quote.yieldBasis === 'measured') && `成品单重 ${weightRate.format(quote.pieceWeight)} g`,
    `数量 ${quote.quantity.toLocaleString('zh-CN')} 件`,
    `含税单价 ${offer.taxedUnitPrice.toFixed(4)} 元/件，含税总额 ${money(offer.taxedTotal)}`,
    `折合未税单价约 ${weightRate.format(offer.untaxedUnitPrice)} 元/件，未税总额 ${money(offer.untaxedTotal)}`,
    quote.loadingIncluded ? '' : '本报价未计装运费。',
  ].filter(Boolean).join('\n');
  try {
    await navigator.clipboard.writeText(text);
    if (snapshot === currentQuote) copyStatus.textContent = '已复制报价。';
  } catch {
    if (snapshot === currentQuote) copyStatus.textContent = '请选中以下报价复制。\n' + text;
  }
});
document.getElementById('station-logout').addEventListener('click', async () => {
  await fetch('/api/logout', {method:'POST'}).catch(() => {});
  location.reload();
});
document.getElementById('station-new').addEventListener('click', () => {
  if (!confirm('新建报价会清除本机这份工位机草稿。继续吗？')) return;
  revision++;
  confirmedPercent = null;
  form.reset();
  previousMaterialChoice = materialChoice.value;
  form.querySelectorAll('details').forEach(section => { section.open = false; });
  try {
    localStorage.removeItem(draftKey);
    draftStatus.textContent = '';
  } catch { draftStatus.textContent = '本机草稿无法清除'; }
  layoutResult.hidden = true;
  feedback(layoutStatus);
  feedback(formError);
  clearQuote('填写必填项后，点击「计算报价」。');
  updateFields();
  schedulePreview();
});

async function start() {
  const draft = restoreDraft();
  previousMaterialChoice = materialChoice.value;
  updateFields();
  const initial = revision;
  await loadMaterials(draft?.values || {});
  updateFields();
  const sheet = form.elements.sourceMode.value !== 'weight';
  const savedDensity = form.elements.density.value.trim();
  const selectedMaterial = catalog.get(materialChoice.value);
  if (initial === revision && draft?.version === 1 && sheet && savedDensity && Number.isFinite(selectedMaterial?.density) && Number(savedDensity) !== selectedMaterial.density) {
    draftStatus.textContent = '旧草稿比重待核对';
    clearQuote(`旧草稿比重 ${savedDensity}，${selectedMaterial.label} 表内比重 ${selectedMaterial.density}。沿用手填值请点击计算，采用表内值请清空比重后计算。`);
    return;
  }
  schedulePreview();
  if (initial !== revision) return;
  if (draft?.calculated === 'quote') await calculateQuote(true);
  else if (draft?.calculated === 'layout' && form.elements.sourceMode.value === 'layout') await previewLayout(true);
}
start();
