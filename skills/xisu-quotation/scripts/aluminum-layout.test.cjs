'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {quote} = require('./quote.cjs');
const {moneyProduct} = require('./quote-arithmetic.cjs');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, '../assets/parameters.reference.json'), 'utf8'));

const largeMale = {
  shape: 'rectangle', length_cm: 17.5, width_cm: 7.5, height_cm: 4, mold_type: 'male',
  material: 'PET', color: '白色', quantity: 15000, measured_thickness_mm: 0.4, tax_included: true,
  quote_aluminum_mold: true
};
const largeFemale = {...largeMale, mold_type: 'female', quantity: 24000};
const smallMale = {...largeMale, quantity: 10000, quote_aluminum_mold: false};

function expectedAluminum({sheetLengthCm, sheetWidthCm, heightCm, edgeCm = 4, price = 26, multiplier = 2, stepMm = 10, density = 2.8}) {
  const moldLengthMm = (sheetLengthCm - edgeCm) * 10;
  const moldWidthMm = (sheetWidthCm - edgeCm) * 10;
  const productHeightMm = heightCm * 10;
  const moldHeightMm = productHeightMm + stepMm;
  const aluminumWeightKg = moldLengthMm * moldWidthMm * moldHeightMm / 1_000_000 * density;
  const aluminumMoldQuote = moneyProduct([aluminumWeightKg, price, multiplier]);
  return {moldLengthMm, moldWidthMm, productHeightMm, moldHeightMm, aluminumWeightKg, aluminumMoldQuote, price, multiplier, stepMm, density};
}

function assertAluminum(result, expected, moldType) {
  assert.equal(result.status, 'pending_review');
  const mold = result.aluminum_mold;
  assert.ok(mold, '应返回普通吸塑机铝模报价');
  assert.equal(mold.kind, 'regular');
  assert.equal(mold.moldType, moldType);
  assert.equal(mold.moldLengthMm, expected.moldLengthMm);
  assert.equal(mold.moldWidthMm, expected.moldWidthMm);
  assert.equal(mold.productHeightMm, expected.productHeightMm);
  assert.equal(mold.baseStepMm, expected.stepMm);
  assert.equal(mold.moldHeightMm, expected.moldHeightMm);
  assert.ok(Math.abs(mold.aluminumWeightKg - expected.aluminumWeightKg) < 1e-12);
  assert.equal(mold.aluminumPricePerKg, expected.price);
  assert.equal(mold.multiplier, expected.multiplier);
  assert.equal(mold.density, expected.density);
  assert.equal(mold.aluminumMoldQuote, expected.aluminumMoldQuote);
  assert.equal(mold.sheetLengthCm, result.calculation.layout.sheetLengthCm);
  assert.equal(mold.sheetWidthCm, result.calculation.layout.sheetWidthCm);
}

const maleQuote = quote(largeMale, config);
assert.equal(maleQuote.calculation.smallBatchShrinkApplied, false);
assert.equal(maleQuote.calculation.layout.cavities, 30);
assert.deepEqual([maleQuote.calculation.layout.sheetLengthCm, maleQuote.calculation.layout.sheetWidthCm], [111.5, 73]);
assertAluminum(maleQuote, expectedAluminum({sheetLengthCm: 111.5, sheetWidthCm: 73, heightCm: 4}), 'male');
assert.equal(maleQuote.aluminum_mold.moldLengthMm, 1075);
assert.equal(maleQuote.aluminum_mold.moldWidthMm, 690);
assert.equal(maleQuote.aluminum_mold.moldHeightMm, 50);
assert.equal(maleQuote.aluminum_mold.aluminumMoldQuote, 5399.94);
assert.match((maleQuote.warnings || maleQuote.calculation.warnings || []).join(''), /普通吸塑机铝模/);
assert.equal(maleQuote.aluminum_mold.moldLengthMm, (maleQuote.calculation.layout.sheetLengthCm - 4) * 10);
assert.equal(maleQuote.aluminum_mold.moldWidthMm, (maleQuote.calculation.layout.sheetWidthCm - 4) * 10);
assert.match(maleQuote.aluminum_mold.note, /工位机铝模/);

const femaleQuote = quote(largeFemale, config);
assert.equal(femaleQuote.calculation.layoutAllowanceSource, 'bleed');
assert.equal(femaleQuote.calculation.layoutAllowanceCm, 1);
assert.equal(femaleQuote.calculation.layout.cavities, 48);
assert.deepEqual([femaleQuote.calculation.layout.sheetLengthCm, femaleQuote.calculation.layout.sheetWidthCm], [115, 72]);
assertAluminum(femaleQuote, expectedAluminum({sheetLengthCm: 115, sheetWidthCm: 72, heightCm: 4}), 'female');
assert.equal(femaleQuote.aluminum_mold.moldHeightMm, 50, '阴模铝模总高仍按产品实际高度加底部台阶，不能改用排版出血');
assert.notEqual(femaleQuote.aluminum_mold.moldHeightMm, 20);
assert.equal(femaleQuote.aluminum_mold.aluminumMoldQuote, 5494.94);

const customConfig = structuredClone(config);
customConfig.regular_aluminum_mold = {price_per_kg: 30, multiplier: 1.5, base_step_mm: 12, density_g_cm3: 2.7};
const customFromConfig = quote(largeMale, customConfig);
assertAluminum(customFromConfig, expectedAluminum({
  sheetLengthCm: 111.5, sheetWidthCm: 73, heightCm: 4, price: 30, multiplier: 1.5, stepMm: 12, density: 2.7
}), 'male');

const customFromOrder = quote({
  ...largeMale,
  aluminum_price_per_kg: 28,
  aluminum_multiplier: 2.5,
  aluminum_base_step_mm: 15,
  aluminum_density_g_cm3: 2.75
}, config);
assertAluminum(customFromOrder, expectedAluminum({
  sheetLengthCm: 111.5, sheetWidthCm: 73, heightCm: 4, price: 28, multiplier: 2.5, stepMm: 15, density: 2.75
}), 'male');

for (const height of [undefined, null, '', 0, '0', -1, -0.2]) {
  const blocked = quote({...largeMale, height_cm: height}, config);
  assert.equal(blocked.status, 'blocked', `高度 ${height} 不能核算铝模`);
  assert.match((blocked.errors || []).join(''), /产品高度|铝模/);
  assert.equal(blocked.aluminum_mold, undefined);
  assert.equal(blocked.taxed_unit, undefined);
}

const zeroHeightWithoutMold = quote({...largeMale, height_cm: 0, mold_type: 'female', quote_aluminum_mold: false, quantity: 24000}, config);
assert.equal(zeroHeightWithoutMold.status, 'pending_review', '未要求铝模时，阴模高度 0 仍可按原规则报价');

const shrunk = quote(smallMale, config);
assert.equal(shrunk.status, 'pending_review');
assert.equal(shrunk.calculation.smallBatchShrinkApplied, true);
assert.equal(shrunk.calculation.fullSheetCavities, 30);
assert.ok(Math.abs(shrunk.calculation.fullSheetEquivalentSheets - 10000 / 30) < 1e-12);
assert.equal(shrunk.calculation.layoutLimitLengthCm, 100);
assert.equal(shrunk.calculation.layoutLimitWidthCm, 66);
assert.equal(shrunk.calculation.layout.cavities, 20);
assert.deepEqual([shrunk.calculation.layout.sheetLengthCm, shrunk.calculation.layout.sheetWidthCm], [90, 61.5]);
assert.ok(shrunk.calculation.layout.cavities < shrunk.calculation.fullSheetCavities);
assert.match(shrunk.calculation.warnings.join(''), /小批量缩版/);
assert.match(shrunk.calculation.warnings.join(''), /100\s*[×x]\s*66/);
assert.match(shrunk.calculation.warnings.join(''), /500/);

const shrunkWithMold = quote({...smallMale, quote_aluminum_mold: true}, config);
assert.equal(shrunkWithMold.calculation.smallBatchShrinkApplied, true);
assertAluminum(shrunkWithMold, expectedAluminum({sheetLengthCm: 90, sheetWidthCm: 61.5, heightCm: 4}), 'male');
assert.equal(shrunkWithMold.aluminum_mold.moldLengthMm, 860);
assert.equal(shrunkWithMold.aluminum_mold.moldWidthMm, 575);

const oversized = quote({
  shape: 'rectangle', length_cm: 96, width_cm: 62, height_cm: 3, mold_type: 'female',
  material: 'PET', color: '白色', quantity: 100, measured_thickness_mm: 0.5, tax_included: true
}, config);
assert.equal(oversized.status, 'pending_review');
assert.equal(oversized.calculation.fullSheetCavities, 1);
assert.equal(oversized.calculation.smallBatchShrinkApplied, false);
assert.equal(oversized.calculation.smallBatchShrinkFallback, true);
assert.equal(oversized.calculation.layout.cavities, 1);
assert.ok(oversized.calculation.layout.sheetLengthCm <= 126 && oversized.calculation.layout.sheetWidthCm <= 76);
assert.match(oversized.calculation.warnings.join(''), /回退|满版/);
assert.match(oversized.calculation.warnings.join(''), /100\s*[×x]\s*66|96\s*[×x]\s*62/);

const largeBatch = quote({
  shape: 'rectangle', length_cm: 7.2, width_cm: 7.7, height_cm: 3.6, mold_type: 'male',
  material: 'PET透明', color: '透明', quantity: 240000, measured_thickness_mm: 0.8, tax_included: true
}, config);
assert.equal(largeBatch.calculation.smallBatchShrinkApplied, false);
assert.equal(largeBatch.calculation.fullSheetEquivalentSheets >= 500, true);
assert.equal(largeBatch.untaxed_unit, 0.1395);
assert.equal(largeBatch.taxed_unit, 0.1535);
assert.equal(largeBatch.taxed_total, 36840);
assert.equal(largeBatch.calculation.layout.cavities, 66);

const boundaryStay = quote({...largeMale, quantity: 15000, quote_aluminum_mold: false}, config);
assert.equal(boundaryStay.calculation.fullSheetEquivalentSheets, 500);
assert.equal(boundaryStay.calculation.smallBatchShrinkApplied, false);
assert.equal(boundaryStay.calculation.layout.cavities, 30);

const boundaryShrink = quote({...largeMale, quantity: 14999, quote_aluminum_mold: false}, config);
assert.ok(boundaryShrink.calculation.fullSheetEquivalentSheets < 500);
assert.equal(boundaryShrink.calculation.smallBatchShrinkApplied, true);
assert.equal(boundaryShrink.calculation.layout.cavities, 20);

const rotatedSmall = quote({
  shape: 'rectangle', length_cm: 20, width_cm: 8, height_cm: 2, mold_type: 'male',
  material: 'PET', color: '白色', quantity: 10000, measured_thickness_mm: 0.4, tax_included: true
}, config);
assert.equal(rotatedSmall.calculation.smallBatchShrinkApplied, true);
assert.ok(rotatedSmall.calculation.alternatives.some(item => item.orientation === '旋转90°'));
assert.ok(rotatedSmall.calculation.layout.cavities >= 1);

console.log('PASS 普通机铝模阴阳模算例、缺高度拦截、小批量缩版、超尺寸回退与大批量回归');
