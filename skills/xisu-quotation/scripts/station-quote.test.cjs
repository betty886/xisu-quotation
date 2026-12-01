'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { quoteStation, previewStationMaterial, estimateOrderLayout } = require('./station-quote.cjs');
const { estimate } = require('./station-layout.cjs');
const { createServer } = require('./web-server.cjs');

// Fictional fixture for testing unit conversion and fees.
const demo = {
  quantity: 1200, cavities: 4, pieceWeight: 8, yieldPercent: 80,
  cycleSeconds: 12, shiftHours: 3, shiftCost: 300, materialPrice: 6, scrapPrice: 2,
  boxCapacity: 100, boxPrice: 2, loadingCost: 8, moldCost: 25, otherCost: 3,
  taxPercent: 5, targetProfit: 20,
};
const sheet = { mode: 'sheet', sheetLengthMm: 400, sheetWidthMm: 250, thicknessMm: 0.4, density: 1 };

test('profit at our offered price uses the outgoing settlement and only the costs entered', () => {
  const order = {quantity:10000, cavities:4, pieceWeight:20, yieldPercent:80, shiftHours:10,
    cycleSeconds:12, shiftCost:600, materialPrice:8, scrapPrice:0, loadingCost:100,
    taxPercent:10, sellingPrice:.33, offerTaxedUnit:.253, targetProfit:200};
  const q = quoteStation(order);
  assert.equal(q.sale.netProfit, 400);
  assert.equal(q.costs.total, 2600);
  assert.equal(q.customerQuote.taxedTotal, 2530);
  assert.equal(q.offerNetProfit, -300);
  const offerOnly = quoteStation({...order, quantity:12000, sellingPrice:null, loadingCost:null});
  assert.equal(offerOnly.loadingIncluded, false);
  assert.equal(offerOnly.sale, null);
  assert.equal(offerOnly.offerNetProfit, -240);
  assert.equal(quoteStation({...order, offerTaxedUnit:null}).offerNetProfit, null);
  const samePrice = quoteStation({...order, quantity:641, sellingPrice:.263, offerTaxedUnit:.263});
  assert.equal(samePrice.sale.untaxedRevenue, samePrice.customerQuote.untaxedTotal);
  assert.equal(samePrice.offerNetProfit, samePrice.sale.netProfit);
});

test('an order fitting the last cycle of a shift is charged just one shift', () => {
  const order = { ...demo, quantity: 32000, cycleSeconds: 5.4, shiftHours: 12, shiftBilling: 'whole',
    targetProfit: null, targetProfitPerShift: 100 };
  const exact = quoteStation(order);
  assert.deepEqual([exact.cyclesPerShift, exact.piecesPerShift, exact.chargedShifts, exact.costs.production, exact.targetProfit],
    [8000, 32000, 1, 300, 100]);
  const next = quoteStation({ ...order, quantity: 32001 });
  assert.deepEqual([next.cycles, next.surplusQuantity, next.chargedShifts, next.costs.production], [8001, 3, 2, 600]);
  assert.equal(quoteStation({ ...order, quantity: 16000, shiftBilling: 'prorated' }).costs.production, 150);
  assert.equal(quoteStation({ ...order, cycleSeconds: '5.41' }).chargedShifts, 2);
});

test('only delivered pieces are packed and invoiced, including a partially filled last carton', () => {
  const order = { ...demo, quantity: 641, cavities: 6, boxCapacity: 320, boxPrice: 8, moldCost: 900,
    offerTaxedUnit: 0.57, taxPercent: 8 };
  const q = quoteStation(order);
  assert.deepEqual([q.cycles, q.producedQuantity, q.surplusQuantity], [107, 642, 1]);
  assert.deepEqual(q.packing, { capacity: 320, boxes: 3, tailPieces: 1 });
  assert.equal(q.costs.packaging, 24);
  assert.ok(Math.abs(q.costs.total - quoteStation({ ...order, moldCost: 0 }).costs.total - 900) < 1e-8);
  assert.equal(q.customerQuote.taxedTotal, 365.37);
  assert.deepEqual(quoteStation({ ...order, quantity: 640 }).packing, { capacity: 320, boxes: 2, tailPieces: 0 });
  assert.equal(quoteStation({ ...order, boxCapacity: null, boxPrice: null }).packing, null);
  assert.equal(quoteStation({ ...order, offerTaxedUnit: .581, quantity: 1225 }).customerQuote.taxedTotal, 711.73);
});

test('each input method charges the final whole mold and sells only the requested units', () => {
  const geometry = { sheetSource: 'layout', productLengthMm: 100, productWidthMm: 50,
    gapMm: 10, edgeMm: 15, layoutMethod: 'manual', layoutAlongLength: 3, layoutAlongWidth: 7 };
  const layout = estimate(geometry);
  const actual = { ...sheet, sheetLengthMm: layout.sheetLengthMm, sheetWidthMm: layout.sheetWidthMm,
    thicknessMm: 1, density: 1, yieldBasis: 'provided' };
  const kgPerPull = actual.sheetLengthMm * actual.sheetWidthMm / 1e6;
  const common = { ...demo, quantity: 100, cavities: 21, pieceWeight: kgPerPull * 1000 * .8 / 21,
    boxCapacity: 100, boxPrice: 2, sellingPrice: .42, offerTaxedUnit: .42 };
  for (const order of [common, { ...common, ...actual }, { ...common, ...actual, ...geometry }]) {
    const q = quoteStation(order);
    assert.deepEqual([q.cycles,q.producedQuantity,q.surplusQuantity], [5,105,5]);
    assert.ok(Math.abs(q.inputKg - 5 * kgPerPull) < 1e-12);
    assert.ok(Math.abs(q.scrapKg - q.inputKg * .2) < 1e-12);
    assert.equal(q.costs.production, 5 / 900 * 300);
    assert.equal(q.costs.packaging, 2);
    assert.equal(q.sale.untaxedRevenue, 40);
    assert.equal(q.customerQuote.taxedTotal, 42);
  }
  const q = quoteStation({ ...common, ...actual, sheetLengthMm:500, sheetWidthMm:600 });
  assert.equal(q.inputKg, 1.5);
  assert.ok(Math.abs(q.goodKg - 1.2) < 1e-12 && Math.abs(q.scrapKg - .3) < 1e-12);
});

test('the station looks up plain sheet costs after weighing the run or explicit purchase batch', () => {
  const standard = { ...demo, quantity:30000, pieceWeight:8, yieldPercent:80, material:'PET', color:'彩色', materialPrice:undefined };
  const q = quoteStation(standard);
  assert.deepEqual([q.inputKg,q.pricePerKg,q.costs.materialPurchase], [300,8.2,2460]);
  for (const [weight,price] of [[499.99,8.2],[500,7.8],[999.99,7.8],[1000,7.2]]) {
    const batch = quoteStation({...standard,purchaseWeightKg:weight});
    assert.equal(batch.pricePerKg,price);
    assert.equal(batch.costs.materialPurchase,300*price);
    assert.equal(batch.procurement.weightSource,'actual');
    assert.equal(previewStationMaterial({...standard,purchaseWeightKg:weight}).procurement.pricePerKg,price);
  }
  for (const [material,prices] of [['普通PVC',[9.5,9,8.5]],['PS',[10.5,10,9.5]]]) {
    for (const [i,quantity] of [30000,50000,100000].entries()) {
      assert.equal(quoteStation({...standard,material,quantity}).pricePerKg,prices[i]);
    }
  }
  const fixed = quoteStation({...standard,material:'PS',color:'白色'});
  assert.equal(fixed.procurement.tier,'固定价');
  assert.equal(fixed.pricePerKg,quoteStation({...standard,material:'PS',color:'白色',quantity:100000}).pricePerKg);
  assert.throws(()=>quoteStation({...standard,materialPrice:6}),/手填原料价/);
  for (const material of ['植布','PET植绒']) assert.throws(()=>quoteStation({...standard,material}),/普通未植绒/);
  assert.throws(()=>quoteStation({...standard,purchaseWeightKg:0}),/正数/);
});

test('actual sheets and layouts use the selected sheet density unless a measured value is supplied', () => {
  const order = { ...demo, mode:'sheet', sheetSource:'actual', sheetLengthMm:600, sheetWidthMm:500,
    thicknessMm:1, yieldBasis:'provided', quantity:10000, material:'PET', color:'彩色', materialPrice:undefined };
  for (const [material, density, kg] of [['PET',1.4,1050], ['PP',.92,690]]) {
    const spec = {...order,material};
    const result = quoteStation(spec);
    const preview = previewStationMaterial(spec);
    assert.deepEqual([result.density, result.densitySource, result.inputKg], [density,'catalog',kg]);
    assert.equal(preview.inputKg, kg);
    assert.equal(preview.procurement.pricePerKg, result.pricePerKg);
    assert.equal(result.costs.materialPurchase,kg*result.pricePerKg);
    const cli = spawnSync(process.execPath,[path.join(__dirname,'station-quote.cjs'),'-'],{input:JSON.stringify(spec),encoding:'utf8'});
    assert.equal(cli.status,0,cli.stderr);
    assert.equal(JSON.parse(cli.stdout).inputKg,kg);
  }
  const layout = quoteStation({...order,sheetSource:'layout',layoutMethod:'manual',productLengthMm:100,
    productWidthMm:50,gapMm:10,edgeMm:15,layoutAlongLength:3,layoutAlongWidth:4});
  assert.equal(layout.inputKg,layout.sheetLengthMm*layout.sheetWidthMm*layout.density/1e6*layout.cycles);
  const config = structuredClone(require('../assets/parameters.reference.json'));
  const pp = config.materials.find(row=>row.material==='PP' && row.color==='彩色');
  const spec = {...order,material:'PP'};
  pp.density_g_cm3 = '1.04';
  assert.equal(quoteStation(spec,config).inputKg,780);
  const measured = quoteStation({...spec,density:'1.02'},config);
  assert.deepEqual([measured.density,measured.densitySource,measured.inputKg],[1.02,'manual',765]);
  for (const density of [0,-1,'x']) assert.throws(()=>quoteStation({...spec,density},config),/原片比重/);
  delete pp.density_g_cm3;
  assert.throws(()=>quoteStation(spec,config),/请填写原片比重/);
  assert.equal(quoteStation({...spec,density:1},config).inputKg,750);
  assert.throws(()=>quoteStation({...order,material:undefined,color:undefined,materialPrice:6}),/请填写原片比重/);
});

test('the customer offer is explicit, priced by delivered units, and independent of internal numbers', () => {
  const order = { ...demo, targetProfit:undefined, boxCapacity:undefined, boxPrice:undefined,
    loadingCost:undefined, moldCost:undefined, otherCost:undefined, sellingPrice:.2625 };
  const internal = quoteStation(order);
  assert.equal(internal.taxedUnitPrice,.1463);
  assert.equal(internal.customerQuote,null);
  const q = quoteStation({...order, sellingPrice:.31,offerTaxedUnit:.2625});
  assert.deepEqual(q.customerQuote,{taxedUnitPrice:.2625,taxedTotal:315,untaxedUnitPrice:.25,untaxedTotal:300});
  assert.equal(q.taxedTotal,175.56);
  assert.equal(q.weightPrices.taxedPerKg,.1463 / 8 * 1000);
  assert.equal(q.weightPrices.untaxedPerG,q.untaxedUnitPrice / 8);
  assert.equal(q.sale.netProfitPerShift,q.sale.netProfit / q.chargedShifts);
  assert.throws(()=>quoteStation({...order,offerTaxedUnit:.26255}),/四位/);
  assert.throws(()=>quoteStation({...order,offerTaxedUnit:0}),/对客/);
});

test('per-shift profit follows billed shifts and cannot stack with a per-order target', () => {
  const order = { ...demo, quantity:9000, targetProfit:undefined, targetProfitPerShift:40 };
  const prorated=quoteStation(order), whole=quoteStation({...order,shiftBilling:'whole'});
  assert.deepEqual([prorated.chargedShifts,prorated.targetProfit],[2.5,100]);
  assert.deepEqual([whole.chargedShifts,whole.targetProfit],[3,120]);
  assert.throws(()=>quoteStation({...order,targetProfit:20}),/一种口径/);
});

test('small manual percentages need explicit confirmation tied to the actual number', () => {
  const small = {...demo,yieldPercent:0.73};
  for (const params of [small,{...small,...sheet,yieldBasis:'provided'}]) {
    assert.throws(()=>quoteStation(params),/0.73% 还是 73%/);
    assert.throws(()=>quoteStation({...params,confirmedYieldPercent:1}),/核对成品率/);
    assert.ok(Math.abs(quoteStation({...params,confirmedYieldPercent:.73}).yieldPercent-.73)<1e-12);
  }
  const low = previewStationMaterial({...small,confirmedYieldPercent:.73});
  const normal = previewStationMaterial({...small,yieldPercent:73});
  assert.ok(Math.abs(low.inputKg - 100*normal.inputKg)<1e-10);
  assert.equal(quoteStation({...small,...sheet,yieldBasis:'measured'}).yieldPercent,80);
});

test('the download-only CLI prices a fictional order using its own inputs', () => {
  const text = execFileSync(process.execPath, [path.join(__dirname, 'station-quote.cjs'), '-'],
    { input: JSON.stringify(demo), encoding: 'utf8' });
  const quote = JSON.parse(text);
  assert.equal(quote.untaxedUnitPrice, 0.2060);
  assert.equal(quote.taxedUnitPrice, 0.2163);
  assert.equal(quote.taxedTotal, 259.56);
  assert.equal(quote.inputKg, 12);
  assert.equal(quote.loadingIncluded, true);
});

test('sheet modes agree with weight mode and missing pricing inputs are rejected', () => {
  const expected = quoteStation(demo).taxedUnitPrice;
  assert.equal(quoteStation({ ...demo, ...sheet, yieldBasis: 'measured' }).taxedUnitPrice, expected);
  assert.equal(quoteStation({ ...demo, ...sheet, yieldBasis: 'projection', pieceAreaCm2: 200 }).taxedUnitPrice, expected);
  assert.equal(quoteStation({ ...demo, ...sheet, yieldBasis: 'provided' }).taxedUnitPrice, expected);
  assert.equal(quoteStation({ ...demo, loadingCost: '' }).loadingIncluded, false);
  assert.throws(() => quoteStation({ ...demo, shiftCost: undefined }), /每班生产费用/);
  assert.throws(() => quoteStation({ ...demo, ...sheet, yieldBasis: 'projection', pieceAreaCm2: 300 }), /超过本模投料/);
  assert.throws(() => quoteStation({ ...demo, boxPrice: undefined }), /同时填写/);
});

test('optional customer selling price reports material margin and net profit', () => {
  const quote = quoteStation({ ...demo, sellingPrice: .2625 });
  assert.equal(quote.quoteBasis, 'target');
  assert.equal(quote.costs.total.toFixed(2), '227.20');
  assert.equal(quote.sale.untaxedRevenue.toFixed(2), '300.00');
  assert.equal(quote.sale.materialGrossProfit.toFixed(2), '232.80');
  assert.equal(quote.sale.netProfit.toFixed(2), '72.80');
  assert.equal(quote.taxedUnitPrice, quoteStation(demo).taxedUnitPrice);
  assert.equal(quoteStation({ ...demo, targetProfit: '', sellingPrice: '' }).sale, null);
  assert.equal(quoteStation({ ...demo, targetProfit: '' }).quoteBasis, 'break_even');
  assert.throws(() => quoteStation({ ...demo, sellingPrice: -1 }), /客户含税单价/);
});

test('product layout adds 40 mm only to sheet width and prices the estimated sheet', () => {
  const layout = {
    productLengthMm: 140, productWidthMm: 90, gapMm: 15, edgeMm: 20,
    layoutMethod: 'manual', layoutAlongLength: 3, layoutAlongWidth: 2,
  };
  const expected = {
    moldLengthMm: 490, moldWidthMm: 235, sheetLengthMm: 490, sheetWidthMm: 275,
    alongLength: 3, alongWidth: 2, cavities: 6, rotated: false,
  };
  assert.deepEqual(estimate(layout), expected);
  const order = { ...demo, ...sheet, yieldBasis: 'provided' };
  const calculated = quoteStation({ ...order, ...layout, sheetSource: 'layout' });
  const direct = quoteStation({ ...order, cavities: 6, sheetLengthMm: 490, sheetWidthMm: 275 });
  assert.equal(calculated.inputKg, direct.inputKg);
  assert.equal(calculated.taxedTotal, direct.taxedTotal);
  assert.throws(() => estimate({ ...layout, edgeMm: undefined }), /模具每边留量/);
});

test('automatic layout checks device limits and only rotates when requested', () => {
  const fits = { productLengthMm: 140, productWidthMm: 90, gapMm: 15, edgeMm: 20,
    layoutMethod: 'auto', maxMoldLengthMm: 500, maxMoldWidthMm: 184 };
  assert.equal(estimate(fits).cavities, 3);
  const rotated = estimate({ ...fits, layoutOrientation: 'compare' });
  assert.equal(rotated.cavities, 4);
  assert.equal(rotated.rotated, true);
  assert.equal(rotated.sheetWidthMm, 220);
  assert.throws(() => estimate({ ...fits, maxMoldLengthMm: 40 }), /超出模具上限/);
  assert.throws(() => estimate({ ...fits, maxMoldWidthMm: undefined }), /模具最大宽/);
});

test('users can enter a shorter preferred length without changing the hard limits', () => {
  const params = { productLengthMm: 100, productWidthMm: 60, gapMm: 10, edgeMm: 15,
    layoutMethod: 'auto', maxMoldLengthMm: 540, maxMoldWidthMm: 250 };
  const regular = estimate({ ...params, preferredMoldLengthMm: 400 });
  assert.equal(regular.moldLengthMm, 350);
  assert.equal(regular.cavities, 9);
  assert.equal(estimate(params).moldLengthMm, 460);
  assert.equal(estimate({ ...params, preferredMoldLengthMm: 700 }).moldLengthMm, 460);
  assert.throws(() => estimate({ ...params, preferredMoldLengthMm: 120 }), /常规模具上限/);
});

test('the same equipment limits govern the layout CLI, the priced run and the purchase preview', () => {
  const item = {productLengthMm:140, productWidthMm:90, gapMm:15, edgeMm:20, layoutMethod:'auto'};
  const large = {...item, maxMoldLengthMm:860, maxMoldWidthMm:760};
  assert.equal(estimateOrderLayout(item).cavities, 21);
  const valid = estimateOrderLayout(large);
  assert.deepEqual([valid.cavities,valid.moldLengthMm,valid.moldWidthMm,valid.sheetWidthMm], [35,800,760,800]);
  const priceOrder = {...demo,...sheet,sheetSource:'layout',yieldBasis:'provided'};
  for (const tooLarge of [{...large,maxMoldLengthMm:861},{...large,maxMoldWidthMm:761}]) {
    assert.throws(()=>estimateOrderLayout(tooLarge), /860 mm、宽 760 mm/);
    assert.throws(()=>quoteStation({...priceOrder,...tooLarge}), /860 mm、宽 760 mm/);
    assert.throws(()=>previewStationMaterial({...priceOrder,...tooLarge}), /860 mm、宽 760 mm/);
    const cli = spawnSync(process.execPath,[path.join(__dirname,'station-quote.cjs'),'--layout','-'],
      {input:JSON.stringify(tooLarge),encoding:'utf8'});
    assert.equal(cli.status,2);
    assert.match(cli.stderr,/860 mm、宽 760 mm/);
    assert.equal(cli.stdout.trim(),'');
  }
  assert.throws(()=>estimateOrderLayout({...item,layoutMethod:'manual',layoutAlongLength:7,layoutAlongWidth:8}), /超出模具上限/);
  const otherMachine = {station_machine:{max_mold_length_mm:1200,max_mold_width_mm:900}};
  assert.equal(estimateOrderLayout({...large,maxMoldLengthMm:1200,maxMoldWidthMm:900},otherMachine).cavities,56);
  assert.throws(()=>estimateOrderLayout(item,{station_machine:{}}), /设备参数/);
  assert.equal(estimateOrderLayout(large,{}).cavities,35);
  const actual = quoteStation({...demo,...sheet,sheetSource:'actual',yieldBasis:'provided',sheetWidthMm:800});
  assert.equal(actual.sheetWidthMm,800);
});

test('the local web route uses the same calculator with the existing session guard', async t => {
  const password = 'synthetic-test-only';
  const server = createServer({ password });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port;
  const post = (route, payload, cookie) => fetch(url + route, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(payload),
  });
  const layoutOrder = { productLengthMm: 140, productWidthMm: 90, gapMm: 15, edgeMm: 20,
    layoutMethod: 'auto', maxMoldLengthMm: 860, maxMoldWidthMm: 760, preferredMoldLengthMm: 600 };
  assert.match(await (await fetch(url + '/station')).text(), /id="login-form"/);
  assert.equal((await post('/api/station-quote', demo)).status, 401);
  assert.equal((await post('/api/station-layout', layoutOrder)).status, 401);
  assert.equal((await post('/api/station-material', demo)).status, 401);
  const login = await post('/api/login', { password });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.match(await (await fetch(url + '/station', { headers: { cookie } })).text(), /id="station-form"/);
  const layout = await post('/api/station-layout', layoutOrder, cookie);
  assert.equal(layout.status, 200);
  assert.deepEqual(await layout.json(), estimate(layoutOrder));
  const oversized = {...layoutOrder,maxMoldLengthMm:1200,maxMoldWidthMm:900};
  const pricedOversize = {...demo,...sheet,...oversized,sheetSource:'layout',yieldBasis:'provided'};
  for (const [route,body] of [['station-layout',oversized],['station-material',pricedOversize],['station-quote',pricedOversize]]) {
    const rejected = await post('/api/'+route,body,cookie);
    assert.equal(rejected.status,422);
    assert.match((await rejected.json()).error.message,/860 mm、宽 760 mm/);
  }
  assert.equal((await post('/api/station-layout', { ...layoutOrder, gapMm: '' }, cookie)).status, 422);
  const quote = await post('/api/station-quote', demo, cookie);
  assert.equal(quote.status, 200);
  assert.deepEqual(await quote.json(), quoteStation(demo));
  const partial = {quantity:30000,cavities:4,pieceWeight:8,yieldPercent:80,material:'PET',color:'彩色'};
  const material = await post('/api/station-material', partial, cookie);
  assert.equal(material.status,200);
  assert.equal((await material.json()).procurement.pricePerKg,8.2);
  assert.equal((await post('/api/station-quote', { ...demo, materialPrice: '' }, cookie)).status, 422);
});
