'use strict';

// Callers validate their inputs. Keep the original decimal places until the
// final cent or complete cycle, including numbers printed in scientific notation.
function decimalFraction(value) {
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, decimal = ''] = mantissa.split('.');
  const digits = BigInt(whole + decimal);
  const scale = decimal.length - Number(exponent);
  return scale < 0
    ? [digits * 10n ** BigInt(-scale), 1n]
    : [digits, 10n ** BigInt(scale)];
}

function moneyProduct(factors, divisor = 1) {
  if (!(divisor > 0 && Number.isFinite(divisor)) ||
      !factors.every(value => Number.isFinite(value) && value >= 0)) return NaN;
  const [divisorDigits, divisorScale] = decimalFraction(divisor);
  let numerator = 100n * divisorScale;
  let denominator = divisorDigits;
  for (const factor of factors) {
    const [digits, scale] = decimalFraction(factor);
    numerator *= digits;
    denominator *= scale;
  }
  const cents = (numerator + denominator / 2n) / denominator;
  return Number(cents) / 100;
}

function completeCycles(hours, seconds) {
  const [hourDigits, hourScale] = decimalFraction(hours);
  const [secondDigits, secondScale] = decimalFraction(seconds);
  return Number(hourDigits * 3600n * secondScale / (hourScale * secondDigits));
}

module.exports = { moneyProduct, completeCycles };
