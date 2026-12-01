'use strict';

const fs = require('node:fs');
const { moneyProduct, completeCycles } = require('./quote-arithmetic.cjs');
const { estimate } = require('./station-layout.cjs');
const { purchasePrice } = require('./purchase-price.cjs');
const reference = require('../assets/parameters.reference.json');
const fields = new Set([
  'mode', 'yieldBasis', 'quantity', 'cavities', 'pieceWeight', 'yieldPercent',
  'sheetLengthMm', 'sheetWidthMm', 'thicknessMm', 'density', 'pieceAreaCm2',
  'cycleSeconds', 'shiftHours', 'shiftBilling', 'shiftCost', 'materialPrice', 'scrapPrice',
  'boxCapacity', 'boxPrice', 'loadingCost', 'moldCost', 'otherCost', 'taxPercent', 'targetProfit', 'sellingPrice',
  'sheetSource', 'productLengthMm', 'productWidthMm', 'gapMm', 'edgeMm',
  'layoutMethod', 'layoutOrientation', 'layoutAlongLength', 'layoutAlongWidth',
  'maxMoldLengthMm', 'maxMoldWidthMm', 'preferredMoldLengthMm',
  'material', 'color', 'purchaseWeightKg', 'confirmedYieldPercent', 'targetProfitPerShift', 'offerTaxedUnit',
]);

class StationInputError extends Error {}

const positive = { positive: true };
const count = { positive: true, integer: true };
const optional = { optional: true };

function reader(order) {
  if (!order || typeof order !== 'object' || Array.isArray(order)) {
    throw new StationInputError('工位机订单须为 JSON 对象。');
  }
  if (Object.keys(order).some(key => !fields.has(key))) {
    throw new StationInputError('订单包含不支持的工位机字段，请对照填写说明。');
  }

  return function read(key, label, { optional = false, positive = false, integer = false, max = 1e9 } = {}) {
    const raw = order[key];
    if (raw == null || (typeof raw === 'string' && !raw.trim())) {
      if (optional) return null;
      throw new StationInputError(`请填写${label}。`);
    }
    const value = typeof raw === 'number' || (typeof raw === 'string' && /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw.trim()))
      ? Number(raw) : NaN;
    if (!Number.isFinite(value) || value < 0 || value > max || (positive && value === 0) ||
        (integer && !Number.isSafeInteger(value))) {
      throw new StationInputError(`${label}数值无效，请核对单位和填写范围。`);
    }
    return value;
  };
}

function stationDevice(config = reference) {
  const device = config.station_machine === undefined ? reference.station_machine : config.station_machine;
  const length = device?.max_mold_length_mm;
  const width = device?.max_mold_width_mm;
  if (![length, width].every(v => Number.isFinite(v) && v >= 1 && v <= 1e6)) {
    throw new StationInputError('请在工位机设备参数中填写有效的模具最大长、宽（mm）。');
  }
  return { maxMoldLengthMm: length, maxMoldWidthMm: width, regularMoldLengthMm: Math.min(length, 600) };
}

function estimateOrderLayout(order, config = reference) {
  if (!order || typeof order !== 'object' || Array.isArray(order)) throw new StationInputError('排模资料须为 JSON 对象。');
  const device = stationDevice(config);
  const blank = value => value == null || (typeof value === 'string' && !value.trim());
  if (Number(order.maxMoldLengthMm) > device.maxMoldLengthMm || Number(order.maxMoldWidthMm) > device.maxMoldWidthMm) {
    throw new StationInputError(`本台设备的模具上限为长 ${device.maxMoldLengthMm} mm、宽 ${device.maxMoldWidthMm} mm，请缩小排模范围。`);
  }
  let input = order;
  if (blank(order.maxMoldLengthMm) && blank(order.maxMoldWidthMm)) {
    input = { ...order, maxMoldLengthMm: device.maxMoldLengthMm, maxMoldWidthMm: device.maxMoldWidthMm };
    if (order.layoutMethod === 'auto' && blank(order.preferredMoldLengthMm)) input.preferredMoldLengthMm = device.regularMoldLengthMm;
  }
  try { return estimate(input); }
  catch (error) { throw new StationInputError(error.message); }
}

function catalogDensity(entry) {
  const raw = entry?.density_g_cm3;
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 && value <= 1e9 ? value : null;
}

function productionRun(order, read, config) {
  const quantity = read('quantity', '订单数量', count);
  const mode = order.mode ?? 'weight';
  const basis = mode === 'weight' ? 'provided' : order.yieldBasis ?? 'measured';
  if (!['weight', 'sheet'].includes(mode) || !['measured', 'projection', 'provided'].includes(basis)) {
    throw new StationInputError('请选择合适的投料方式和成品率依据。');
  }

  const sheetSource = mode === 'sheet' ? order.sheetSource || 'actual' : null;
  if (sheetSource !== null && !['actual', 'layout'].includes(sheetSource)) {
    throw new StationInputError('请选择拉片尺寸来源。');
  }
  const layout = sheetSource === 'layout' ? estimateOrderLayout(order, config) : null;
  const cavities = layout?.cavities ?? read('cavities', '每模件数', count);
  const material = catalogMaterial(order, config);
  let sheetArea;
  let sheetLengthMm = null;
  let sheetWidthMm = null;
  let inputPerCycle;
  let density = null;
  let densitySource = null;
  let tableDensity = null;
  if (mode === 'sheet') {
    sheetLengthMm = layout?.sheetLengthMm ?? read('sheetLengthMm', '拉片长度', positive);
    sheetWidthMm = layout?.sheetWidthMm ?? read('sheetWidthMm', '拉片宽度', positive);
    sheetArea = sheetLengthMm * sheetWidthMm;
    const manualDensity = read('density', '原片比重', { ...positive, optional: true });
    tableDensity = catalogDensity(material);
    density = manualDensity ?? tableDensity;
    if (density === null) throw new StationInputError('请填写原片比重，或选择已配有比重的采购材料。');
    densitySource = manualDensity === null ? 'catalog' : 'manual';
    inputPerCycle = sheetArea * read('thicknessMm', '原片厚度', positive) * density / 1000;
  }
  let pieceWeight;
  if (mode === 'weight' || basis === 'measured') pieceWeight = read('pieceWeight', '成品单件克重', positive);
  let yieldRatio;
  if (basis === 'measured') {
    yieldRatio = pieceWeight * cavities / inputPerCycle;
  } else if (basis === 'projection') {
    yieldRatio = read('pieceAreaCm2', '单件裁切投影面积', positive) * 100 * cavities / sheetArea;
  } else {
    const percent = read('yieldPercent', '成品率（0 到 100 之间，不能为 0）', { ...positive, max: 100 });
    if (percent <= 1 && read('confirmedYieldPercent', '已核对的成品率', optional) !== percent) {
      throw new StationInputError(`请核对成品率，是 ${percent}% 还是 ${Number((percent * 100).toPrecision(12))}%？`);
    }
    yieldRatio = percent / 100;
  }
  if (!Number.isFinite(yieldRatio) || yieldRatio <= 0 || yieldRatio > 1 + 1e-12) {
    throw new StationInputError('成品总重或裁切投影超过本模投料，请核对拉片规格、克重和模穴数。');
  }
  yieldRatio = Math.min(yieldRatio, 1);
  if (mode === 'weight') inputPerCycle = pieceWeight * cavities / yieldRatio;
  if (pieceWeight === undefined) pieceWeight = inputPerCycle * yieldRatio / cavities;
  const cycles = Math.ceil(quantity / cavities);
  const producedQuantity = cycles * cavities;
  if (!Number.isSafeInteger(producedQuantity)) throw new StationInputError('生产件数超出计算范围。');
  const inputKg = inputPerCycle * cycles / 1000;
  const goodKg = producedQuantity * pieceWeight / 1000;
  const scrapKg = Math.max(0, inputKg - goodKg);
  const procurement = catalogPurchase(material, inputKg, order.purchaseWeightKg);
  return {
    quantity, cycles, cavities, producedQuantity, surplusQuantity: producedQuantity - quantity,
    inputKg, goodKg, scrapKg, pieceWeight, yieldPercent: yieldRatio * 100,
    yieldBasis: basis, sheetSource, layout, sheetLengthMm, sheetWidthMm, density, densitySource, tableDensity, procurement,
  };
}

function catalogMaterial(order, config) {
  if (!(order.material || order.color)) {
    if (order.purchaseWeightKg != null && String(order.purchaseWeightKg).trim()) {
      throw new StationInputError('请先选择采购材料和颜色，再填写采购批量。');
    }
    return null;
  }
  if (!Array.isArray(config?.materials)) throw new StationInputError('请核对当前参数表的采购材料。');
  const matches = config.materials.filter(entry => entry.material === order.material && entry.color === order.color);
  if (matches.length !== 1 || order.material.includes('植绒') || order.material === '植布') {
    throw new StationInputError('请选择参数表中对应的普通未植绒片材和颜色。');
  }
  if (order.materialPrice != null && String(order.materialPrice).trim()) {
    throw new StationInputError('选择材料表计价时请移除手填原料价。');
  }
  return matches[0];
}

function catalogPurchase(material, inputKg, actualKg) {
  if (!material) return null;
  try {
    return { material: material.material, color: material.color, ...purchasePrice(material, inputKg, actualKg) };
  } catch (error) { throw new StationInputError(error.message); }
}

function previewStationMaterial(order, config = reference) {
  const {inputKg, procurement, density, densitySource, tableDensity} = productionRun(order, reader(order), config);
  return {inputKg, procurement, density, densitySource, tableDensity};
}

function quoteStation(order, config = reference) {
  const read = reader(order);
  const run = productionRun(order, read, config);
  const { quantity, cavities, cycles, inputKg, scrapKg, pieceWeight } = run;

  const seconds = read('cycleSeconds', '每模秒数', positive);
  const hours = read('shiftHours', '每班有效工时', { ...positive, max: 24 });
  const dailyCycles = completeCycles(hours, seconds);
  const piecesPerShift = dailyCycles * cavities;
  if (dailyCycles < 1 || !Number.isSafeInteger(piecesPerShift)) {
    throw new StationInputError('班次有效产能无效，请核对工时、秒数和每模件数。');
  }
  const billing = order.shiftBilling ?? 'prorated';
  if (!['prorated', 'whole'].includes(billing)) {
    throw new StationInputError('班次费用请选择按工时分摊或按整班计费。');
  }
  const shifts = cycles / dailyCycles;
  const chargedShifts = billing === 'whole' ? Math.ceil(shifts) : shifts;
  const production = chargedShifts * read('shiftCost', '每班生产费用（无费用时填 0）');
  const pricePerKg = run.procurement?.pricePerKg ?? read('materialPrice', '原料单价');
  const materialPurchase = inputKg * pricePerKg;
  const scrapRevenue = scrapKg * read('scrapPrice', '废料回收价（无收入时填 0）');
  const materialNet = materialPurchase - scrapRevenue;

  const boxCapacity = read('boxCapacity', '每箱件数', { ...count, optional: true });
  const boxPrice = read('boxPrice', '纸箱单价', optional);
  if ((boxCapacity === null) !== (boxPrice === null)) {
    throw new StationInputError('每箱件数和纸箱单价请同时填写。');
  }
  const packing = boxCapacity === null ? null : {
    capacity: boxCapacity, boxes: Math.ceil(quantity / boxCapacity), tailPieces: quantity % boxCapacity,
  };
  const packaging = packing === null ? 0 : packing.boxes * boxPrice;
  const loading = read('loadingCost', '整单装运费', optional);
  const mold = read('moldCost', '整单模具费', optional) ?? 0;
  const other = read('otherCost', '整单其他费用', optional) ?? 0;
  const orderTarget = read('targetProfit', '整单目标加价', optional);
  const shiftTarget = read('targetProfitPerShift', '每班目标净利', optional);
  if (shiftTarget !== null && orderTarget !== null) throw new StationInputError('目标净利请选择整单或每班一种口径。');
  const targetProfit = shiftTarget !== null ? shiftTarget * chargedShifts : orderTarget ?? 0;
  const taxPercent = read('taxPercent', '税点（未税填 0）', { max: 100 });
  const taxFactor = 1 + taxPercent / 100;
  const sellingPrice = read('sellingPrice', '客户含税单价', { ...positive, optional: true });
  const offer = read('offerTaxedUnit', '我方对客含税单价', { ...positive, optional: true });
  if (offer !== null && Number(offer.toFixed(4)) !== offer) throw new StationInputError('我方对客单价最多保留四位小数。');
  const cost = materialNet + production + packaging + (loading ?? 0) + mold + other;
  const quoteBase = Math.max(0, cost + targetProfit) / quantity;
  const roundUp = amount => {
    const scaled = amount * 10000;
    return Math.ceil(scaled - Math.min(1e-8, scaled * Number.EPSILON * 2)) / 10000;
  };
  const untaxedUnitPrice = roundUp(quoteBase);
  const taxedUnitPrice = roundUp(quoteBase * taxFactor);
  const total = unit => moneyProduct([unit, quantity]);
  function settlePrice(unit) {
    if (unit === null) return null;
    const taxedTotal = total(unit);
    return {
      taxedUnitPrice: unit, taxedTotal, untaxedUnitPrice: unit / taxFactor,
      untaxedTotal: moneyProduct([taxedTotal, 100], 100 + taxPercent),
    };
  }
  const customerQuote = settlePrice(offer);
  const untaxedRevenue = settlePrice(sellingPrice)?.untaxedTotal ?? null;
  const result = {
    ...run, currency: 'CNY', untaxedUnitPrice, taxedUnitPrice,
    untaxedTotal: total(untaxedUnitPrice), taxedTotal: total(taxedUnitPrice),
    quoteBasis: targetProfit > 0 ? 'target' : 'break_even',
    cyclesPerShift: dailyCycles, piecesPerShift, chargedShifts, packing, targetProfit, targetProfitPerShift: shiftTarget, pricePerKg,
    loadingIncluded: loading !== null,
    weightPrices: {
      untaxedPerG: untaxedUnitPrice / pieceWeight, taxedPerG: taxedUnitPrice / pieceWeight,
      untaxedPerKg: untaxedUnitPrice / pieceWeight * 1000, taxedPerKg: taxedUnitPrice / pieceWeight * 1000,
    },
    customerQuote,
    offerNetProfit: customerQuote === null ? null : customerQuote.untaxedTotal - cost,
    costs: { materialPurchase, scrapRevenue, materialNet, production, packaging, loading, mold, other, total: cost },
    sale: untaxedRevenue === null ? null : {
      untaxedRevenue, materialGrossProfit: untaxedRevenue - materialNet, netProfit: untaxedRevenue - cost,
      netProfitPerShift: (untaxedRevenue - cost) / chargedShifts,
    },
  };
  if (Object.values(result).some(v => typeof v === 'number' && !Number.isFinite(v))) {
    throw new StationInputError('数值超出算价范围，请核对单位。');
  }
  return result;
}

if (require.main === module) {
  try {
    const layoutOnly = process.argv[2] === '--layout';
    const offset = layoutOnly ? 3 : 2;
    const input = process.argv[offset];
    const configPath = process.argv[offset + 1];
    if (!input || process.argv.length > offset + 2) throw new StationInputError('用法：node scripts/station-quote.cjs [--layout] 订单.json [参数.json]；用 - 从标准输入读取。');
    let order;
    try { order = JSON.parse(fs.readFileSync(input === '-' ? 0 : input, 'utf8').replace(/^\uFEFF/, '')); }
    catch { throw new StationInputError('请提供有效的 JSON 文件或标准输入。'); }
    if (!order || typeof order !== 'object' || Array.isArray(order)) throw new StationInputError('请提供 JSON 对象。');
    const config = configPath ? JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '')) : reference;
    console.log(JSON.stringify(layoutOnly ? estimateOrderLayout(order, config) : quoteStation(order, config), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}

module.exports = { quoteStation, previewStationMaterial, estimateOrderLayout, stationDevice, catalogDensity, StationInputError };
