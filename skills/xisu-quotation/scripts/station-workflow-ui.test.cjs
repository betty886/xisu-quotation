'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium, expect } = require('@playwright/test');
const { createServer } = require('./web-server.cjs');
const reference = require('../assets/parameters.reference.json');

test('station purchase, yield choices, target selection and locally recovered quotes', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'station-test-'));
  const configPath = path.join(dir, 'parameters.json');
  const config = structuredClone(reference);
  config.tax_multiplier = 1.06;
  config.station_machine = {max_mold_length_mm:560, max_mold_width_mm:650};
  fs.writeFileSync(configPath, JSON.stringify(config));
  const server = createServer({ configPath, password: 'test-local-only' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({headless:true});
  t.after(async () => {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
    fs.unlinkSync(configPath);
    fs.rmdirSync(dir);
  });
  const context = await browser.newContext({viewport:{width:390,height:844}});
  await context.addInitScript(() => Object.defineProperty(navigator,'clipboard',{value:{
    writeText: async text => {
      if (window.copyDenied) throw new Error('clipboard unavailable');
      window.copiedQuote = text;
    },
  }}));
  const url = 'http://127.0.0.1:' + server.address().port + '/station';
  let page = await context.newPage();
  const field = name => page.locator('#station-form [name="' + name + '"]');
  const byId = id => page.locator('#station-' + id);
  const calculate = () => page.getByRole('button', {name:'计算报价',exact:true}).click();
  await page.goto(url);
  await page.locator('#password').fill('test-local-only');
  await page.locator('#login').click();
  await field('materialChoice').selectOption({label:'PET · 彩色'});
  await expect(field('maxMoldLengthMm')).toHaveAttribute('max','560');
  await expect(field('maxMoldWidthMm')).toHaveValue('650');
  await expect(field('layoutSize').locator('[value="regular"]')).toHaveText('常规版（长 ≤ 560 mm）');
  const choices = await field('materialChoice').locator('option').allTextContents();
  assert.ok(choices.includes('镀金PET · 彩色') && !choices.some(s => /植绒|植布/.test(s)));
  for (const [name,value] of Object.entries({quantity:30000,cavities:4,pieceWeight:8,yieldPercent:80,
    cycleSeconds:12,shiftHours:3,scrapPrice:2,shiftCost:30,taxPercent:5,sellingPrice:.31,offerTaxedUnit:.2625})) {
    await field(name).fill(String(value));
  }
  await expect(byId('material-hint')).toContainText('本单投料 300 kg');
  await expect(byId('material-hint')).toContainText('8.2 元/kg');
  await expect(byId('material-hint')).toContainText('自选参数表');
  await field('purchaseWeightKg').fill('500');
  await expect(byId('material-hint')).toContainText('7.8 元/kg');
  await field('purchaseWeightKg').fill('1000');
  await expect(byId('material-hint')).toContainText('7.2 元/kg');
  await calculate();
  await expect(byId('offer-summary')).toContainText('7,875.00');
  await byId('copy-quote').click();
  await expect.poll(()=>page.evaluate(()=>window.copiedQuote)).toContain('材料 PET · 彩色');
  await expect.poll(()=>page.evaluate(()=>window.copiedQuote)).not.toMatch(/采购|1,?000 kg|元\/kg|利润|排模/);
  await byId('cost-details').locator('summary').click();
  await expect(byId('cost-result')).toContainText('2,160.00');
  await field('materialChoice').selectOption({label:'PS · 白色'});
  await expect(field('purchaseWeightKg')).toBeDisabled();
  await expect(byId('material-hint')).toContainText('固定价 · 9.5');
  await field('materialChoice').selectOption({label:'PET · 彩色'});
  await field('purchaseWeightKg').fill('');

  await field('yieldPercent').fill('0.73');
  await expect(byId('yield-estimate')).toContainText('0.73% 投料');
  await expect(byId('yield-estimate')).toContainText('73% 投料');
  await calculate();
  await expect(byId('form-error')).toContainText('先选择');
  await expect(byId('copy-quote')).toBeDisabled();
  await byId('keep-percent').click();
  await calculate();
  await expect(byId('yield-percent')).toHaveText('成品率 0.73%');
  await field('yieldPercent').fill('0.72');
  await expect(byId('keep-percent')).toHaveText('按 0.72%');
  await byId('use-ratio').click();
  await expect(field('yieldPercent')).toHaveValue('72');
  await field('yieldPercent').fill('80');
  await field('quantity').fill('9000');
  await page.locator('summary').filter({hasText:'装运、纸箱'}).click();
  await field('targetProfit').fill('13');
  await field('profitMode').selectOption('shift');
  await field('targetProfitPerShift').fill('40');
  await calculate();
  await expect(byId('cost-result')).toContainText('整单目标净利¥ 100.00');
  await field('shiftBilling').selectOption('whole');
  await calculate();
  await expect(byId('cost-result')).toContainText('整单目标净利¥ 120.00');
  await expect(byId('cost-result')).toContainText('每班产能900 模 · 3,600 件');
  await field('boxCapacity').fill('128');
  await field('boxPrice').fill('2');
  await calculate();
  await expect(byId('cost-result')).toContainText('订单装箱71 箱 · 满箱 128 件 · 尾箱 40 件');
  await expect(byId('cost-result')).toContainText('纸箱费¥ 142.00');
  await field('boxCapacity').fill('');
  await field('boxPrice').fill('');
  await field('profitMode').selectOption('order');
  await calculate();
  await expect(byId('cost-result')).toContainText('整单目标净利¥ 13.00');
  await expect(byId('quote-heading')).toHaveText('内部目标价');
  const originalPrice = await byId('taxed').innerText();
  assert.ok(Number(originalPrice) > 0);
  // A different purchase table on reopen must change internal prices, not the explicit offer.
  config.materials.find(m => m.material === 'PET' && m.color === '彩色').price_per_kg += 1;
  fs.writeFileSync(configPath,JSON.stringify(config));
  await page.close();
  page = await context.newPage();
  await page.goto(url);
  await expect(byId('draft-status')).toContainText('重新计价');
  await expect(field('sellingPrice')).toHaveValue('0.31');
  await expect(field('offerTaxedUnit')).toHaveValue('0.2625');
  await expect(byId('taxed')).not.toHaveText(originalPrice);
  await expect(byId('material-hint')).toContainText('9.2 元/kg');
  await expect(byId('offer-summary')).toContainText('2,362.50');
  await expect(byId('copy-quote')).toBeEnabled();
  await page.route('**/api/station-quote', route => route.fulfill({status:503,contentType:'application/json',
    body:JSON.stringify({error:{message:'测试请求失败'}})}));
  await calculate();
  await expect(byId('form-error')).toContainText('测试请求失败');
  await expect(byId('taxed')).toHaveText('—');
  await expect(byId('copy-quote')).toBeDisabled();
  await page.unroute('**/api/station-quote');
  await field('quantity').fill('');
  await page.reload();
  await expect(field('quantity')).toHaveValue('');
  await expect(byId('taxed')).toHaveText('—');
  await expect(byId('copy-quote')).toBeDisabled();
  page.once('dialog',dialog => dialog.accept());
  await byId('new').click();
  await expect(field('sellingPrice')).toHaveValue('');
  await expect(field('offerTaxedUnit')).toHaveValue('');
  await page.reload();
  await expect(field('materialChoice')).toHaveValue('');
  assert.equal(await page.evaluate(()=>localStorage.length),0);
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new Error('disabled in test'); };
  });
  for (const [name,value] of Object.entries({quantity:100,cavities:21,pieceWeight:8,yieldPercent:80,cycleSeconds:12,
    shiftHours:3,materialPrice:6,scrapPrice:2,shiftCost:30,taxPercent:5})) await field(name).fill(String(value));
  await calculate();
  await expect(byId('draft-status')).toContainText('无法保存');
  await expect(byId('run-count')).toHaveText('5 模 · 105 件（多产 5 件）');
  await page.setViewportSize({width:320,height:740});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);

  const ordinary = await context.newPage();
  await ordinary.goto(new URL('/',url).href);
  await expect(ordinary.locator('#tax-mode-included')).toHaveText('含税 ×1.06');
  await expect(ordinary.locator('#parameter-source')).toContainText('自选参数表');
  // A freshly calculated quote owns its tax label even if the file changed since opening the page.
  config.tax_multiplier = 1.04;
  fs.writeFileSync(configPath,JSON.stringify(config));
  await ordinary.locator('#variant').selectOption({label:'PET · 彩色'});
  for (const [name,value] of Object.entries({length:20,width:10,height:2,quantity:10000,thickness:.4,'purchase-weight':650})) {
    await ordinary.locator('#'+name).fill(String(value));
  }
  await ordinary.locator('label:has(#mold-male)').click();
  await ordinary.locator('#calculate').click();
  await expect(ordinary.locator('#tax-mode-included')).toHaveText('含税 ×1.04');
  await ordinary.evaluate(()=>{window.copyDenied=true;});
  await ordinary.locator('#copy-quote').click();
  const manualCopy = ordinary.locator('#copy-status');
  await expect(manualCopy).toContainText('含税产品总额：'+await ordinary.locator('#total-price').innerText());
  await expect(manualCopy).toContainText('另计费用');
  await expect(manualCopy).not.toContainText('采购');
  await ordinary.locator('#quantity').fill('');
  await expect(manualCopy).toHaveText('');
  await expect(ordinary.locator('#quote-announcement')).toHaveText('');
  config.tax_multiplier = true;
  fs.writeFileSync(configPath,JSON.stringify(config));
  await ordinary.reload();
  await expect(ordinary.locator('#parameter-source')).toContainText('自选参数表');
  await expect(ordinary.locator('#tax-mode-included')).toHaveText('含税');
});
