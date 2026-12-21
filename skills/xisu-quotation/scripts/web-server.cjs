'use strict';
// Local-only HTTP adapter for the same public calculation engine used by the Skill.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {quoteWithFlockWeight} = require('./quote.cjs');
const {quoteStation, previewStationMaterial, estimateOrderLayout, stationDevice, catalogDensity, StationInputError} = require('./station-quote.cjs');
const root = path.resolve(__dirname, '..');
const web = path.join(root, 'web');
const parameterFile = path.join(root, 'assets', 'parameters.reference.json');
const staticFiles = new Map([
  ['/station', ['station.html', 'text/html; charset=utf-8']],
  ['/station.js', ['station.js', 'text/javascript; charset=utf-8']],
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/mold-guide.svg', ['mold-guide.svg', 'image/svg+xml']]
]);
const allowedFields = new Set(['variantId','length','width','height','dimensionUnit','quantity','thicknessMm','weightG','weightBasis','moldType','shape','taxIncluded','purchaseWeightKg','quoteAluminumMold']);
const publicFiles = new Map([
  ['/login.js', ['login.js', 'text/javascript; charset=utf-8']],
  ['/login.html', ['login.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']]
]);
const SESSION_COOKIE = 'xisu_quote_session';
const empty = x => x == null || typeof x === 'string' && !x.trim();
class RequestError extends Error { constructor(message, field, status=422) { super(message); this.field=field; this.status=status; } }
function num(value, label, field, {optional=false, allowZero=false, integer=false, max=1e9}={}) {
  if (empty(value)) { if (optional) return null; throw new RequestError(`请填写${label}。`,field); }
  if (!(typeof value==='number' || typeof value==='string' && /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim()))) throw new RequestError(`${label}请填写有效数字。`,field);
  const v=Number(value);
  if (!Number.isFinite(v) || (allowZero ? v<0 : v<=0) || v>max || (integer && !Number.isSafeInteger(v))) throw new RequestError(`${label}须为有效${integer?'正整数':allowZero?'非负数':'正数'}。`,field);
  return v;
}
function loadConfig(file=parameterFile) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function variants(config, forStation = false) {
  if(!config || !Array.isArray(config.materials) || !config.cloth) throw Error('Invalid parameter file');
  const items=config.materials;
  const cloth=['白色','黑色','其他'].map(color=>({material:'植布',color}));
  const keys=new Set();
  const entries = forStation ? items.filter(entry => !String(entry.material).includes('植绒') && entry.material !== '植布') : [...items,...cloth];
  return entries.map(entry=>{
    const {material,color,purchase_weight_surcharges_per_kg} = entry;
    if(typeof material!=='string'||typeof color!=='string'||!material||!color) throw Error('Invalid material');
    const key=JSON.stringify([material,color]);if(keys.has(key)) throw Error('Duplicate material');keys.add(key);
    return {variantId:'v_'+crypto.createHash('sha256').update(key).digest('hex').slice(0,12),material,color,
      label:material==='PET透明'?'PET透明':`${material} · ${color}`,requiresThicknessWeight:material!=='植布',
      allowsPurchaseWeight:purchase_weight_surcharges_per_kg!==undefined, ...(forStation ? {density:catalogDensity(entry)} : {})};
  });
}
async function calculate(payload, config, options={}) {
  if (!payload || typeof payload!=='object' || Array.isArray(payload)) throw new RequestError('请填写有效规格。',undefined,400);
  if (Object.keys(payload).some(k=>!allowedFields.has(k))) throw new RequestError('报价规格包含不支持的字段。',undefined,400);
  const selected=variants(config).find(v=>v.variantId===payload.variantId);
  if (!selected) throw new RequestError('请选择材质与颜色。','variantId');
  const moldMissing = empty(payload.moldType);
  if (!moldMissing && !['male','female'].includes(payload.moldType)) throw new RequestError('请选择阴模或阳模。','moldType');
  if (Object.prototype.hasOwnProperty.call(payload,'taxIncluded') && typeof payload.taxIncluded !== 'boolean') throw new RequestError('请选择含税或未税。','taxIncluded');
  if (!['cm','mm'].includes(payload.dimensionUnit)) throw new RequestError('请选择尺寸单位。','dimensionUnit');
  const shape=payload.shape || 'rectangle';if(!['rectangle','circle','ellipse','hexagon','triangle'].includes(shape))throw new RequestError('请选择支持的产品形状。','shape');
  const max=payload.dimensionUnit==='mm'?10000:1000,div=payload.dimensionUnit==='mm'?10:1;
  const l=num(payload.length,'产品长度','length',{max});
  const w=num(payload.width,'产品宽度','width',{optional:['circle','hexagon'].includes(shape),max});
  const h=num(payload.height,'产品高度','height',{allowZero:true,max});
  const quantity=num(payload.quantity,'订单数量','quantity',{integer:true,max:100000000});
  const thickness=num(payload.thicknessMm,'厚度','thicknessMm',{optional:true,max:100});
  const weight=num(payload.weightG,'单件克重','weightG',{optional:true,max:1000000});
  const purchaseWeight=selected.allowsPurchaseWeight?num(payload.purchaseWeightKg,'本批采购重量','purchaseWeightKg',{optional:true}):null;
  const taxIncluded=payload.taxIncluded !== false;
  if (Object.prototype.hasOwnProperty.call(payload,'quoteAluminumMold') && typeof payload.quoteAluminumMold !== 'boolean') throw new RequestError('是否核算普通吸塑机铝模必须明确选择。','quoteAluminumMold');
  const quoteAluminumMold=payload.quoteAluminumMold===true;
  if(quoteAluminumMold && !(h>0)) throw new RequestError('核算普通吸塑机铝模需要正数产品高度，不能按 0 计算铝模。','height');
  if(selected.material.includes('植绒') && thickness===null && weight!==null && !['finished','substrate'].includes(payload.weightBasis))throw new RequestError('请选择植绒克重的称重阶段。','weightBasis');
  const order={material:selected.material,color:selected.color,shape,length_cm:l/div,width_cm:w===null?undefined:w/div,height_cm:h/div,quantity,
    ...(moldMissing?{}:{mold_type:payload.moldType}),
    ...(purchaseWeight===null?{}:{purchase_weight_kg:purchaseWeight}),
    ...(thickness!==null?{measured_thickness_mm:thickness}:{}), ...(weight!==null?{weight_g:weight}:{}), ...(selected.material.includes('植绒')&&thickness===null&&weight!==null?{weight_basis:payload.weightBasis}:{}),tax_included:taxIncluded,
    ...(quoteAluminumMold?{quote_aluminum_mold:true}:{})};
  let result;
  try { result=await quoteWithFlockWeight(order,config); } catch(e) {throw new RequestError(e.message);}
  if(result.status==='blocked'||![result.taxed_unit,result.untaxed_unit,result.taxed_total].every(x=>typeof x==='number'&&Number.isFinite(x)&&x>0)) throw new RequestError(result.errors?.join('；')||'该规格暂无法自动报价，请核对输入。');
  const thicknessSource=selected.material==='植布'?'not_required':thickness!==null?'measured':weight!==null?'weight_estimate':'height_estimate';
  const notes=['价格为参考报价，具体订单请核对材料、规格和费用。'];
  if(thicknessSource==='weight_estimate')notes.push(selected.material.includes('植绒')?(payload.weightBasis==='finished'?'按成品克重和参考比重估算等效厚度，仅供参考，不是裸基材厚度。':'按裸片克重和裸基材参考比重估算厚度，需实测复核。'):'按单件净重估算厚度，需复核。');
  if(thicknessSource==='height_estimate')notes.push('按产品高度估算厚度，需复核。');
  if(selected.material==='植布')notes.push('植布按面积报价，产品长宽方向固定。');
  if(selected.material.includes('植绒'))notes.push(result.calculation.procurement
    ? '植绒按公开成品参考价加重量档差额，采用该材料参考比重。'
    : '植绒材料按参数表的参考单价和比重报价，实际样品需复核。');
  if(result.review_label)notes.unshift(result.review_label);
  const thicknessMm=thicknessSource==='not_required'?null:result.calculation.thicknessMm;
  if(thicknessSource!=='not_required'&&!(Number.isFinite(thicknessMm)&&thicknessMm>0))throw new RequestError('厚度计算结果无效，请核对输入。');
  const calc=result.calculation, layout=calc.layout, adopted=calc.adoptedCavities;
  const margin=(calc.targetMargin??0)/100, passthrough=calc.passthroughTotal??0;
  const rawUntaxed=(calc.pricedCostTotal/(1-margin)+passthrough)/quantity;
  const rawTaxed=(calc.pricedCostTotal*calc.materialTaxFactor/(1-margin)+passthrough)/quantity;
  if(calc.procurement){
    const {weightText,weightSource,tier,pricePerKg}=calc.procurement;
    notes.push(`采购重量${weightSource==='actual'?'按输入':'按排版估算'} ${weightText} kg，采用「${tier}」价格，材料单价 ${pricePerKg.toFixed(2)} 元/kg。`);
  }
  if(calc.smallBatchShrinkApplied)notes.push(`小批量缩版：满版折合 ${calc.fullSheetEquivalentSheets.toFixed(4)} 张，排版上限收窄至 ${calc.layoutLimitLengthCm} × ${calc.layoutLimitWidthCm} cm。`);
  else if(calc.smallBatchShrinkFallback)notes.push(`小批量缩版回退满版：单件在 100 × 66 cm 上限内排不下。满版折合 ${calc.fullSheetEquivalentSheets.toFixed(4)} 张。`);
  if(result.aluminum_mold)notes.push(`普通吸塑机铝模 ${result.aluminum_mold.moldLengthMm} × ${result.aluminum_mold.moldWidthMm} × ${result.aluminum_mold.moldHeightMm} mm，参考报价 ${result.aluminum_mold.aluminumMoldQuote.toFixed(2)} 元，未计入产品单价。工位机铝模水路密封留边不适用。`);
  return {referenceUnitPrice:result.taxed_unit,untaxedUnitPrice:result.untaxed_unit,total:result.taxed_total,untaxedTotal:result.untaxed_total,quotedTotal:taxIncluded?result.taxed_total:result.untaxed_total,quantity,currency:'CNY',taxIncluded,thicknessSource,thicknessMm,reviewLabel:result.review_label,assumptions:result.assumptions,moldType:calc.moldType,moldDefaulted:Boolean(result.mold_defaulted),
    smallBatchShrinkApplied:Boolean(calc.smallBatchShrinkApplied),smallBatchShrinkFallback:Boolean(calc.smallBatchShrinkFallback),fullSheetCavities:calc.fullSheetCavities,fullSheetEquivalentSheets:calc.fullSheetEquivalentSheets,layoutLimitLengthCm:calc.layoutLimitLengthCm,layoutLimitWidthCm:calc.layoutLimitWidthCm,
    ...(result.aluminum_mold?{aluminumMold:result.aluminum_mold}:{}),
    layout:{orientation:layout.orientation,columns:layout.columns,rows:layout.rows,theoreticalCavities:layout.cavities,adoptedCavities:adopted,cavitySource:calc.cavitySource,sheetLengthCm:layout.sheetLengthCm,sheetWidthCm:layout.sheetWidthCm,occupiedLengthCm:layout.occupiedLengthCm,occupiedWidthCm:layout.occupiedWidthCm,areaCm2:layout.areaCm2,alternatives:(calc.alternatives||[]).map(item=>({orientation:item.orientation,cavities:item.cavities,sheetLengthCm:item.sheetLengthCm,sheetWidthCm:item.sheetWidthCm,areaCm2:item.areaCm2}))},
    taxMultiplier:calc.materialTaxFactor,
    ...(thicknessSource==='weight_estimate'?{weightAreaCm2:calc.weightAreaCm2,weightAreaNote:calc.weightAreaNote}:{}),
    perSheet:{materialCost:calc.sheetMaterialCost,processingCost:calc.sheetProcessingCost,processingBase:calc.baseSheetProcessingCost,processingIncrement:calc.processingIncrement,weightKg:calc.density==null?null:layout.areaCm2*calc.thicknessMm*calc.density/10000,areaM2:calc.sheetAreaM2,pricingSheets:calc.theoreticalSheets,productionSheets:calc.productionSheets,smallOrderSheets:calc.smallOrderCount,smallOrderFee:calc.smallOrderFee},
    perPiece:{material:calc.sheetMaterialCost*calc.theoreticalSheets/quantity,processing:calc.sheetProcessingCost*calc.theoreticalSheets/quantity,smallOrder:calc.smallOrderFee/quantity,rawUntaxed,rawTaxed,untaxedUnit:result.untaxed_unit,taxedUnit:result.taxed_unit},
    ...(calc.procurement?{procurement:calc.procurement}:{}),
    ...(selected.material.includes('植绒')?{flockPricePerKg:result.calculation.materialPrice,flockDensity:result.calculation.density}:{}),reference:true,notes,exclusions:['运费','模具费','包装费及其他特殊要求费用']};
}
function sendJson(res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body));}
function readJson(req) {
  return new Promise((resolve,reject)=>{let chunks=[],size=0,rejected=false;const timer=setTimeout(()=>{if(!rejected){rejected=true;reject(new RequestError('请求超时。',undefined,408));req.resume();}},5000);
    req.on('data',chunk=>{size+=chunk.length;if(size>8192){if(!rejected){rejected=true;reject(new RequestError('请求内容过长。',undefined,413));}chunks=[];return;}if(!rejected)chunks.push(chunk);});
    req.on('end',()=>{clearTimeout(timer);if(rejected)return;try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))}catch{reject(new RequestError('输入格式无效。',undefined,400))}});
    req.on('error',err=>{clearTimeout(timer);if(!rejected){rejected=true;reject(err)}});
    req.on('aborted',()=>{clearTimeout(timer);if(!rejected){rejected=true;reject(new RequestError('请求已中断。',undefined,400))}});
  });
}
function readCookie(req, name) {
  const raw=req.headers.cookie||'';
  for (const part of raw.split(';')) {
    const text=part.trim();
    const eq=text.indexOf('=');
    if (eq>0 && text.slice(0,eq)===name) return decodeURIComponent(text.slice(eq+1));
  }
  return '';
}
function passwordsMatch(input, expected) {
  const a=crypto.createHash('sha256').update(String(input),'utf8').digest();
  const b=crypto.createHash('sha256').update(String(expected),'utf8').digest();
  return crypto.timingSafeEqual(a,b);
}
function sendFile(res, req, entry) {
  let file;try{file=fs.readFileSync(path.join(web,entry[0]));}catch{throw new RequestError('页面暂不可用，请检查安装文件。',undefined,404)}
  res.writeHead(200,{'Content-Type':entry[1],'Content-Length':file.length});res.end(req.method==='HEAD'?undefined:file);
}
const unconfiguredHtml = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>内部报价未配置</title><body style="font-family:sans-serif;padding:48px"><h1>内部报价未配置</h1><p>请设置环境变量 QUOTE_PASSWORD 后再启动。口令不要写进代码或仓库。</p></body></html>`;
function createServer({configPath=parameterFile, password=process.env.QUOTE_PASSWORD}={}) {
  const gatePassword=typeof password==='string'?password:'';
  const configured=gatePassword.length>0;
  const sessions=new Map();
  function sessionOk(req) {
    const token=readCookie(req, SESSION_COOKIE);
    const expires=sessions.get(token);
    if (!token || !expires || expires<Date.now()) { if (token) sessions.delete(token); return false; }
    return true;
  }
  const server=http.createServer(async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    try {
      const port=server.address()?.port,host=(req.headers.host||'').toLowerCase();
      const hostCount=req.rawHeaders.filter((_,i)=>i%2===0&&req.rawHeaders[i].toLowerCase()==='host').length;
      if(hostCount!==1 || ![`127.0.0.1:${port}`,`localhost:${port}`].includes(host))throw new RequestError('请通过本机报价页面访问。',undefined,403);
      const origin=req.headers.origin;
      if(origin && ![`http://127.0.0.1:${port}`,`http://localhost:${port}`].includes(origin))throw new RequestError('请求来源不受支持。',undefined,403);
      const requestUrl=new URL(req.url,'http://127.0.0.1');const pathname=requestUrl.pathname;
      const authed=configured && sessionOk(req);
      if(req.method==='POST'&&pathname==='/api/login'){
        if(!configured)throw new RequestError('未配置 QUOTE_PASSWORD，不能登录。',undefined,503);
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))throw new RequestError('请提交JSON格式。',undefined,415);
        const body=await readJson(req);
        if(!body||typeof body.password!=='string'||!passwordsMatch(body.password,gatePassword))throw new RequestError('口令不正确。',undefined,401);
        const token=crypto.randomBytes(32).toString('base64url');
        sessions.set(token, Date.now()+12*60*60*1000);
        res.setHeader('Set-Cookie',`${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200`);
        return sendJson(res,200,{ok:true});
      }
      if(req.method==='POST'&&pathname==='/api/logout'){
        const token=readCookie(req, SESSION_COOKIE); sessions.delete(token);
        res.setHeader('Set-Cookie',`${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
        return sendJson(res,200,{ok:true});
      }
      if((req.method==='GET'||req.method==='HEAD')&&publicFiles.has(pathname))return sendFile(res,req,publicFiles.get(pathname));
      if(!configured){
        if(req.method==='GET'&&(pathname==='/'||pathname==='/index.html')){res.writeHead(503,{'Content-Type':'text/html; charset=utf-8'});res.end(unconfiguredHtml);return;}
        throw new RequestError('未配置 QUOTE_PASSWORD，不能报价。',undefined,503);
      }
      if(!authed){
        if(req.method==='GET'&&(pathname==='/'||pathname==='/index.html'||pathname==='/station'))return sendFile(res,req,publicFiles.get('/login.html'));
        throw new RequestError('请先输入内部口令。',undefined,401);
      }
      if(req.method==='GET'&&pathname==='/api/options'){
        const config = loadConfig(configPath);
        const priceTableSource = path.resolve(configPath) === parameterFile ? '内置参考表' : '自选参数表';
        const forStation = requestUrl.searchParams.get('view') === 'station';
        const options = { variants: variants(config, forStation), priceTableSource };
        if (forStation) options.stationDevice = stationDevice(config);
        else {
          const value = config.tax_multiplier;
          const factor = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
          options.taxMultiplier = Number.isFinite(factor) && factor >= 1 ? factor : null;
        }
        return sendJson(res,200,options);
      }
      if(req.method==='POST'&&['/api/quote','/api/station-quote','/api/station-layout','/api/station-material'].includes(pathname)){
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))throw new RequestError('请提交JSON格式。',undefined,415);
        const body=await readJson(req);
        if(pathname==='/api/station-layout')return sendJson(res,200,estimateOrderLayout(body,loadConfig(configPath)));
        if(pathname==='/api/station-material')return sendJson(res,200,previewStationMaterial(body,loadConfig(configPath)));
        if(pathname==='/api/station-quote')return sendJson(res,200,quoteStation(body,loadConfig(configPath)));
        return sendJson(res,200,await calculate(body,loadConfig(configPath)));
      }
      if(req.method!=='GET' && req.method!=='HEAD')throw new RequestError('请求方式不受支持。',undefined,405);
      const entry=staticFiles.get(pathname);if(!entry)throw new RequestError('页面不存在。',undefined,404);
      return sendFile(res,req,entry);
    } catch(e) {if(res.headersSent||res.destroyed)return;const known=e instanceof RequestError||e instanceof StationInputError;sendJson(res,known?(e.status||422):500,{error:{message:known?e.message:'报价服务暂不可用，请核对参数文件。',...(known&&e.field?{field:e.field}:{})}});}
  });return server;
}
function openBrowser(url) {
 const {spawn}=require('node:child_process');
 let cmd,args;
 if(process.platform==='win32'){cmd='rundll32.exe';args=['url.dll,FileProtocolHandler',url];}
 else if(process.platform==='darwin'){cmd='open';args=[url];}
 else {cmd='xdg-open';args=[url];}
 const child=spawn(cmd,args,{detached:true,stdio:'ignore',windowsHide:true});
 child.on('error',()=>console.error('无法自动打开浏览器，请手动访问上面的地址。'));child.unref();
}
if(require.main===module){
 try {
  const raw=process.env.QUOTE_PORT||'18771';if(!/^\d+$/.test(raw)||Number(raw)<1||Number(raw)>65535)throw Error('QUOTE_PORT 须为 1 至 65535 的端口。');
  const args=process.argv.slice(2);let configPath=parameterFile,shouldOpen=false,useTemporaryPassword=false;
  for(let i=0;i<args.length;i++){
   if(args[i]==='--open'){shouldOpen=true;continue;}
   if(args[i]==='--temporary-password'){useTemporaryPassword=true;continue;}
   if(args[i]==='--config'&&i+1<args.length){configPath=path.resolve(args[++i]);continue;}
   throw Error('用法：node scripts/web-server.cjs [--open] [--temporary-password] [--config 参数文件.json]');
  }
  const configuredPassword=process.env.QUOTE_PASSWORD;
  const temporaryPassword=!configuredPassword&&useTemporaryPassword?crypto.randomBytes(12).toString('base64url'):null;
  const password=configuredPassword||temporaryPassword;
  if(!password)throw Error('请设置 QUOTE_PASSWORD，或用 --temporary-password 为本次本机使用生成口令。');
  variants(loadConfig(configPath));
  const server=createServer({configPath,password});server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'端口已被使用；请设置 QUOTE_PORT 后重试。':'报价服务启动失败：'+e.message);process.exitCode=1});
  server.listen(Number(raw),'127.0.0.1',()=>{
   const url=`http://127.0.0.1:${server.address().port}/`;
   console.log('报价页面已启动：'+url);
   if(temporaryPassword)console.log('本次登录口令：'+temporaryPassword);
   console.log('使用报价台时请保留此窗口。');
   if(shouldOpen)openBrowser(url);
  });
 }catch(e){console.error('报价服务启动失败：'+e.message);process.exitCode=1;}
}
module.exports={createServer,calculate,variants};
