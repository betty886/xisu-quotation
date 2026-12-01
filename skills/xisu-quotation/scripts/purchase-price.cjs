'use strict';

function amount(value, label, allowZero = false) {
  if (!['number', 'string'].includes(typeof value) || String(value).trim() === '') {
    throw new Error(label + '须为有效数字。');
  }
  const result = Number(value);
  if (!Number.isFinite(result) || (allowZero ? result < 0 : result <= 0)) {
    throw new Error(label + '须为有效' + (allowZero ? '非负数' : '正数') + '。');
  }
  return result;
}

// Both machines buy from the same table. Only estimated weights get float tolerance at a boundary.
function purchasePrice(entry, estimatedKg, actualKg) {
  const basePricePerKg = amount(entry.price_per_kg, '材料单价');
  const measured = actualKg != null && !(typeof actualKg === 'string' && !actualKg.trim());
  const weightKg = amount(measured ? actualKg : estimatedKg, measured ? '本批采购重量' : '估算用料重量');
  const weightSource = measured ? 'actual' : 'estimated';
  const table = entry.purchase_weight_surcharges_per_kg;
  let tier = '固定价';
  let surchargePerKg = 0;
  let upperExclusiveKg = Infinity;
  if (table !== undefined) {
    if (!table || typeof table !== 'object' || Array.isArray(table)) throw new Error('重量档差额配置无效，请核对材料表。');
    const small = amount(table.under_500, '不足500 kg档差额', true);
    const medium = amount(table.from_500, '500至不足1000 kg档差额', true);
    const compared = measured ? weightKg : weightKg + Number.EPSILON * weightKg * 8;
    if (compared < 500) { tier = '不足500 kg'; surchargePerKg = small; upperExclusiveKg = 500; }
    else if (compared < 1000) { tier = '500至不足1000 kg'; surchargePerKg = medium; upperExclusiveKg = 1000; }
    else tier = '1000 kg起';
  }
  // Show the entered kg exactly. Round estimates only when the displayed kg stays in the priced tier.
  const roundedKg = Number(weightKg.toFixed(3));
  const weightText = String(measured || roundedKg === 0 || roundedKg >= upperExclusiveKg ? weightKg : roundedKg);
  return { weightKg, weightText, weightSource, tier, basePricePerKg, surchargePerKg, pricePerKg: basePricePerKg + surchargePerKg };
}

module.exports = { purchasePrice };
