'use strict';
const fs=require('fs'),path=require('path');
const {calculateTray,weightArea}=require('./tray-engine.cjs');
const {purchasePrice}=require('./purchase-price.cjs');
const {moneyProduct}=require('./quote-arithmetic.cjs');
const missing=x=>x===undefined||x===null||typeof x==='string'&&x.trim()==='';
const n=(x,label,{zero=false}={})=>{if(typeof x==='boolean'||missing(x)||!Number.isFinite(Number(x))||(zero?Number(x)<0:Number(x)<=0))throw Error(`${label}须为有效${zero?'非负数':'正数'}。`);return Number(x)};
function heightEstimate(name,height){const h=n(height,'高度');let v;if(/^(普通)?PVC|^PET|^触感PET|^镀金PET/.test(name))v=h*.1;else if(/^PS/.test(name))v=h*.1+.1;else if(/^PP/.test(name))v=(h*.1+.1)*1.1;else throw Error('材料没有对应高度估厚规则。');const x=Math.floor((v*100+1e-9)/5+.5)*.05;if(x<=0)throw Error('估算厚度归整为零，请核对。');return Number(x.toFixed(2));}
const aluminumDefaults={price_per_kg:26,multiplier:2,base_step_mm:10,density_g_cm3:2.8};
function wantsRegularAluminumMold(order){
 if(!Object.prototype.hasOwnProperty.call(order,'quote_aluminum_mold')||missing(order.quote_aluminum_mold)||order.quote_aluminum_mold===false)return false;
 if(order.quote_aluminum_mold===true)return true;
 throw Error('quote_aluminum_mold 必须为 true 或 false。');
}
function aluminumParam(order,config,orderKey,configKey,label){
 const fromOrder=order[orderKey], fromConfig=config.regular_aluminum_mold?.[configKey], fallback=aluminumDefaults[configKey];
 if(!missing(fromOrder))return n(fromOrder,label);
 if(!missing(fromConfig))return n(fromConfig,label);
 return fallback;
}
function quoteRegularAluminumMold(order,config,result){
 const heightCm=order.height_cm;
 if(missing(heightCm)||typeof heightCm==='boolean'||!Number.isFinite(Number(heightCm))||Number(heightCm)<=0){
  return {status:'blocked',errors:['核算普通吸塑机铝模需要正数产品高度，不能按 0 或缺失高度计算铝模。'],warnings:result.warnings||[]};
 }
 const layout=result.calculation?.layout;
 if(!layout)return {status:'blocked',errors:['缺少最终排版结果，无法核算普通吸塑机铝模。']};
 const edgeCm=n(config.machine?.total_edge_length_cm??4,'片材边料');
 const moldLengthMm=(layout.sheetLengthCm-edgeCm)*10, moldWidthMm=(layout.sheetWidthCm-edgeCm)*10;
 if(!(moldLengthMm>0&&moldWidthMm>0))return {status:'blocked',errors:['最终排版片材扣边料后的铝模长宽无效，请核对排版。']};
 const price=aluminumParam(order,config,'aluminum_price_per_kg','price_per_kg','铝价');
 const multiplier=aluminumParam(order,config,'aluminum_multiplier','multiplier','铝模报价倍数');
 const baseStepMm=aluminumParam(order,config,'aluminum_base_step_mm','base_step_mm','铝模底部台阶');
 const density=aluminumParam(order,config,'aluminum_density_g_cm3','density_g_cm3','铝密度');
 const productHeightMm=Number(heightCm)*10;
 const moldHeightMm=productHeightMm+baseStepMm;
 const aluminumWeightKg=moldLengthMm*moldWidthMm*moldHeightMm/1_000_000*density;
 const aluminumMoldQuote=moneyProduct([aluminumWeightKg,price,multiplier]);
 if(!Number.isFinite(aluminumMoldQuote))return {status:'blocked',errors:['普通吸塑机铝模报价超出有效范围，请核对尺寸与参数。']};
 return {kind:'regular',moldType:result.calculation.moldType,sheetLengthCm:layout.sheetLengthCm,sheetWidthCm:layout.sheetWidthCm,edgeCm,moldLengthMm,moldWidthMm,productHeightMm,baseStepMm,moldHeightMm,density,aluminumWeightKg,aluminumPricePerKg:price,multiplier,aluminumMoldQuote,note:'普通吸塑机铝模按最终排版片材扣每方向边料后的排模区计算长宽，总高按产品实际高度加底部台阶；不加件间 15 mm，也不加每边 20 mm。工位机铝模水路密封留边（gapMm:15 / edgeMm:20）不适用于本算法。'};
}
function quoteRaw(order,config){
 if(!order||typeof order!=='object'||Array.isArray(order))throw Error('订单须为JSON对象。');
 const machine=config.machine,cloth=order.material==='植布';if(!machine||!Array.isArray(config.materials)||!Array.isArray(config.processing_tiers)||!Array.isArray(config.small_order_tiers))throw Error('参数文件缺少机器、材料或费用档位；请使用参考参数格式。');
 if(machine.total_edge_length_cm!==machine.total_edge_width_cm)throw Error('当前程序只支持两方向边料合计相同，请核对机器配置。');
 let entries=cloth?[]:config.materials.filter(m=>m.material===order.material&&m.color===order.color);if(!cloth&&entries.length!==1)throw Error('材料与颜色参数缺失或重复，请核对。');
 const entry=cloth?config.cloth:entries[0];if(cloth&&!['白色','黑色','其他'].includes(order.color))throw Error('植布颜色请选择白色、黑色或其他。');
 const density=cloth?null:n(entry.density_g_cm3,'材料比重'),price=n(cloth?entry.price_per_m2:entry.price_per_kg,'材料单价'),base=n(cloth?entry.processing_per_sheet:(entry.processing_base_per_sheet??config.default_processing_per_sheet),'加工费',{zero:true}),tax=n(config.tax_multiplier,'含税系数');if(tax<1)throw Error('含税系数不能小于1。');
 let thickness=order.measured_thickness_mm,weight=order.weight_g;for(const [name,value] of [['厚度',thickness],['克重',weight]])if(!missing(value))n(value,name);
 let assumed=[];let mold=order.mold_type;if(missing(mold)){if(!config.allow_preliminary_male_mold_default&&!cloth)throw Error('请选择模具类型。');mold=cloth?'female':'male';assumed.push('未提供模具，暂按'+(cloth?'阴模':'阳模')+'计算。');}
 if(!['male','female'].includes(mold))throw Error('模具类型请选择 male 或 female。');
 let bleedCm=config.female_total_bleed_cm;if(mold==='female'&&!missing(order.total_bleed_cm)){bleedCm=n(order.total_bleed_cm,'阴模总出血');assumed.push('阴模总出血为手工填写，需复核。');}
 if(!cloth&&missing(thickness)&&missing(weight)){if(!config.allow_height_based_estimate)throw Error('请提供厚度或克重。');thickness=heightEstimate(order.material,order.height_cm);assumed.push('厚度按高度估算，仅供参考。');}
 if(!cloth&&order.material.includes('植绒')){
  if(!missing(order.thickness_basis)&&order.thickness_basis!=='substrate')throw Error('植绒厚度须为裸基材厚度。');
  if(missing(thickness))throw Error('植绒净重无法直接使用，请提供与成品参数配套的裸基材厚度。');
  assumed.push(entry.purchase_weight_surcharges_per_kg===undefined?'采用材料参考单价与比重，适用于简易估价。':'采用植绒参考比重，材料价按公开成品参考价和采购重量档核定。');
 }
 if(!cloth&&missing(thickness)&&!missing(weight))assumed.push('厚度按净重反推，为估算值。');
 const quantityRules=config.small_order_tiers.map((t,i)=>({name:'小单费档'+(i+1),material:'全部材料',min:t.min_sheets_inclusive===0?1:t.min_sheets_inclusive,max:t.max_sheets_exclusive===null?1000000000:t.max_sheets_exclusive-1,fee:t.fee,status:'已确认'}));
 const smallBatch=config.small_batch_layout||{};
 const rules={materials:[{name:order.material,density,processingPerSheet:base,taxFactor:tax,status:'已确认'}],prices:[{material:order.material,color:order.color,price,basis:'直接使用颜色原料价',status:'已确认'}],processingTiers:config.processing_tiers.map(t=>({min:t.min_cavities,max:t.max_cavities,fee:.6+t.surcharge_per_sheet,status:'已确认'})),quantityRules,layout:{maxLengthCm:machine.max_length_cm,maxWidthCm:machine.max_width_cm,edgeCm:machine.total_edge_length_cm,gapCm:machine.gap_cm,smallBatchThresholdSheets:smallBatch.threshold_sheets??500,smallBatchMaxLengthCm:smallBatch.max_length_cm??100,smallBatchMaxWidthCm:smallBatch.max_width_cm??66,status:'已确认'},freight:{status:'已确认'},source:{notice:config.notice||'参数为参考值，使用前请核对。'}};
 const pt=order.pass_through||{}, freight=pt.freight||{mode:'pickup'}, mode=freight.mode||'pickup';if(!['pickup','manual','volume'].includes(mode))throw Error('运费方式只支持 pickup、manual、volume。');if(mode==='volume'){
  for(const key of ['pieces_per_box','carton_length_cm','carton_width_cm','carton_height_cm','rate_per_m3'])n(freight[key],key,{zero:key==='rate_per_m3'});
  Object.assign(rules.freight,{cartonLengthCm:freight.carton_length_cm,cartonWidthCm:freight.carton_width_cm,cartonHeightCm:freight.carton_height_cm,ratePerM3:freight.rate_per_m3});
 }
 const frac=(value,label)=>{const a=missing(value)?0:n(value,label,{zero:true});if(a>=1)throw Error(label+'必须小于1。');return a*100};
 const input={shape:order.shape||'rectangle',lengthCm:order.length_cm,widthCm:order.width_cm,heightCm:order.height_cm,customAreaCm2:order.custom_area_cm2,moldType:mold,bleedCm,quantity:order.quantity,material:order.material,color:order.color,thicknessMm:thickness,weightG:weight,rejectRate:frac(order.defect_rate,'不良率'),targetMargin:frac(order.extra_margin_rate??config.default_extra_margin_rate,'额外毛利率'),minMargin:frac(config.minimum_margin_rate,'最低毛利率'),taxIncluded:order.tax_included??true,priceConfirmed:true,manualUnit:'',clothPricePerM2:cloth?price:undefined,clothProcessingPerSheet:cloth?base:undefined,moldFee:pt.mold_fee??0,packagingFee:pt.packaging_fee??0,otherFee:pt.other_fee??0,freightMode:mode==='manual'?'手填':mode==='volume'?'按体积':'自提',freightTotal:freight.amount,packPerBox:freight.pieces_per_box};
 if(typeof input.taxIncluded!=='boolean')throw Error('tax_included 必须为 true 或 false。');
 const pricing={resolvePurchasePrice:entry?.purchase_weight_surcharges_per_kg===undefined?undefined:
   estimatedKg=>purchasePrice(entry,estimatedKg,order.purchase_weight_kg)};
 const result=calculateTray(input,rules,pricing);const errors=[...result.errors,...result.blockers];if(errors.length||!result.canQuote)return {status:'blocked',errors,warnings:result.warnings};
 if(result.procurement?.weightSource==='estimated')assumed.push('采购重量按含边料的排版毛重和整张生产数估算，请核对实际采购重量。');
 // Show both prices using independent calculations before unit rounding.
 const other=calculateTray({...input,taxIncluded:!input.taxIncluded},rules,pricing);
 const resultPrice=input.taxIncluded?result:other, resultUntaxed=input.taxIncluded?other:result;
 // Avoid displaying the rounded reverse-converted figure beside the independently calculated price.
 delete result.untaxedFinalUnit; delete result.taxIncludedFinalUnit; delete result.untaxedSuggestedUnit; delete result.taxIncludedSuggestedUnit;
 return {status:'pending_review',status_reason:'参考参数及假设需使用者核对',assumptions:assumed,mold_defaulted:assumed.some(item=>item.includes('未提供模具')),selected:input.taxIncluded?'含税':'未税',taxed_unit:resultPrice.finalUnit,untaxed_unit:resultUntaxed.finalUnit,taxed_total:resultPrice.total,untaxed_total:resultUntaxed.total,calculation:result};
}
function flockWeightThickness(order,config){
 const entries=config.materials.filter(m=>m.material===order.material&&m.color===order.color);
 if(entries.length!==1)throw Error('材料与颜色参数缺失或重复，请核对。');
 if(!['finished','substrate'].includes(order.weight_basis))throw Error('请确认克重是植绒后成品还是植绒前裸片，并填写 weight_basis。');
 const length=n(order.length_cm,'长度'),weight=n(order.weight_g,'单件克重'),shape=order.shape||'rectangle';
 const width=['circle','hexagon'].includes(shape)?length:n(order.width_cm,'宽度');
 const customArea=shape==='custom'?n(order.custom_area_cm2,'异形实际面积'):null;
 const mold=missing(order.mold_type)?'male':order.mold_type;
 const area=weightArea(shape,length,width,customArea,mold,n(order.height_cm,'产品高度',{zero:true}));
 let density=entries[0].density_g_cm3;
 if(order.weight_basis==='substrate'){
  const base={'PVC植绒':'普通PVC','PS植绒':'PS','PET植绒':'PET'}[order.material];
  const bare=config.materials.filter(x=>x.material===base&&x.color===order.color);
  if(!base||bare.length!==1)throw Error('裸基材参考比重缺失或重复，请核对。');
  density=bare[0].density_g_cm3;
 }
 return {area,thickness:weight*10/(area*n(density,'参考比重'))};
}
function labelReview(result){
 if(!result||result.status==='blocked')return result;
 if(Array.isArray(result.assumptions)&&result.assumptions.length){
  if(!result.assumptions.includes('初步报价、待复核'))result.assumptions.unshift('初步报价、待复核');
  result.review_label='初步报价、待复核';
 }else result.review_label=null;
 return result;
}
function quote(order,config){
 const flocked=String(order?.material||'').includes('植绒'), inferred=flocked&&missing(order.measured_thickness_mm)&&!missing(order.weight_g);
 const aluminumRequested=order&&typeof order==='object'&&!Array.isArray(order)?wantsRegularAluminumMold(order):false;
 if(aluminumRequested&&(missing(order.height_cm)||typeof order.height_cm==='boolean'||!Number.isFinite(Number(order.height_cm))||Number(order.height_cm)<=0)){
  return labelReview({status:'blocked',errors:['核算普通吸塑机铝模需要正数产品高度，不能按 0 或缺失高度计算铝模。']});
 }
 let r;
 if(inferred){
  if(!missing(order.thickness_basis)&&order.thickness_basis!=='substrate')throw Error('植绒厚度须为裸基材厚度。');
  const {area,thickness:t}=flockWeightThickness(order,config);
  if(!Number.isFinite(t)||t<=0||t>100)throw Error('克重估算厚度无效，请核对。');
  r=quoteRaw({...order,measured_thickness_mm:t},config);
  if(r.status!=='blocked'){
   r.calculation.weightAreaCm2=area;
   r.calculation.thicknessSource=order.weight_basis==='finished'?'flock_finished_equivalent':'flock_substrate_estimate';
   r.assumptions.push(order.weight_basis==='finished'?'按植绒参考比重和成品克重估算等效厚度，仅用于参考报价，不是裸基材厚度。':'按裸基材参考比重和裸片克重估算厚度，需实测复核。');
  }
 }else{
  r=quoteRaw(order,config);
  if(flocked&&missing(order.measured_thickness_mm)&&missing(order.weight_g)&&r.status!=='blocked')r.calculation.thicknessSource='heightReference';
 }
 if(r.calculation?.weightAreaCm2){
  const calc=r.calculation;
  if(calc.moldType==='female')calc.weightAreaNote='阴模按产品投影面积';
  else if(calc.shape==='custom')calc.weightAreaNote='异形阳模按填写的面积，请确认已包含翻边';
  else if(calc.shape==='circle')calc.weightAreaNote='阳模直径加一次高度的 1/3';
  else if(calc.shape==='hexagon')calc.weightAreaNote='阳模长对角线加一次高度的 1/3';
  else calc.weightAreaNote=calc.shape==='triangle'?'阳模底边和平面高各加一次产品高度的 1/3':'阳模长、宽各加一次高度的 1/3';
  r.assumptions.push(calc.weightAreaNote+'，反推面积 '+Number(calc.weightAreaCm2.toFixed(4))+' cm²。');
 }
 if(r.status!=='blocked'&&r.calculation){
  r.warnings=[...(r.calculation.warnings||[])];
  r.small_batch_shrink_applied=Boolean(r.calculation.smallBatchShrinkApplied);
  r.small_batch_shrink_fallback=Boolean(r.calculation.smallBatchShrinkFallback);
  r.full_sheet_cavities=r.calculation.fullSheetCavities;
  r.full_sheet_equivalent_sheets=r.calculation.fullSheetEquivalentSheets;
  r.layout_limit_length_cm=r.calculation.layoutLimitLengthCm;
  r.layout_limit_width_cm=r.calculation.layoutLimitWidthCm;
 }
 if(aluminumRequested){
  if(r.status==='blocked')return labelReview(r);
  const mold=quoteRegularAluminumMold(order,config,r);
  if(mold.status==='blocked')return labelReview(mold);
  r.aluminum_mold=mold;
  r.warnings=[...(r.warnings||[]),mold.note];
  r.assumptions=[...(r.assumptions||[]),`普通吸塑机铝模参考报价 ${mold.aluminumMoldQuote.toFixed(2)} 元，未计入产品单价；工位机铝模请走工位机水路密封留边规则。`];
 }
 return labelReview(r);
}
async function quoteWithFlockWeight(order,config){return quote(order,config);}
if(require.main===module){(async()=>{try{const [orderFile,configFile]=process.argv.slice(2);if(!orderFile)throw Error('用法：node scripts/quote.cjs 订单.json [参数.json]');const order=JSON.parse(fs.readFileSync(orderFile,'utf8')),config=JSON.parse(fs.readFileSync(configFile||path.join(__dirname,'../assets/parameters.reference.json'),'utf8'));const result=await quoteWithFlockWeight(order,config);console.log(JSON.stringify(result,null,2));if(result.status==='blocked')process.exitCode=2;}catch(e){console.error(JSON.stringify({status:'blocked',errors:[e.message]}));process.exitCode=2;}})();}
module.exports={quote,quoteWithFlockWeight,heightEstimate,quoteRegularAluminumMold};
