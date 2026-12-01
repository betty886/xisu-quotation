# 普通片材工位机报价

用于普通未植绒片材成品。按本单实测克重、拉片、产能和价格填写，适用于估算整单保本价和对客报价。

| 输入 | 字段与单位 |
|---|---|
| 投料依据 | `mode` 填 `weight`（克重与成品率，默认），或 `sheet`（实际拉片） |
| 数量与模穴 | `quantity` 订单件数，`cavities` 每模成品件数 |
| 克重模式 | `pieceWeight` 成品单件克重 g，`yieldPercent` 成品率百分数，例如 80% 填 80 |
| 拉片尺寸来源 | `sheetSource` 填 `actual`（直接填写，默认）或 `layout`（按单件尺寸排模） |
| 已知实际拉片 | `sheetLengthMm` 拉片长 mm，`sheetWidthMm` 拉片宽 mm |
| 根据产品排模 | `productLengthMm`、`productWidthMm` 为单件外部长宽 mm。填 `gapMm` 件间净距和 `edgeMm` 模具每边留量，单位 mm |
| 排模方式 | `layoutMethod` 为 `manual` 时填 `layoutAlongLength`、`layoutAlongWidth`。选 `auto` 可直接使用常规版，或成对填写 `maxMoldLengthMm`、`maxMoldWidthMm` 指定设备以内的排模范围。`preferredMoldLengthMm` 可进一步限制模具长度。允许整体旋转 90° 时，`layoutOrientation` 可填 `compare` |
| 片材参数 | `thicknessMm` 原片厚度 mm。选材料和颜色后，拉片或排模按该片材表内比重核算。实测比重可填 `density`（g/cm³）覆盖，手填采购价时需同时提供比重。按克重和成品率核算时无需填比重 |
| 拉片模式的成品率 | `yieldBasis` 填 `measured`（实测克重，输入 `pieceWeight`）、`projection`（单件裁切投影面积，输入 `pieceAreaCm2`，单位 cm²）或 `provided`（直接输入 `yieldPercent`） |
| 有效产能 | `cycleSeconds` 秒/模，`shiftHours` 每班有效工时 |
| 采购片材 | 填参数表中的 `material` 和 `color`。有重量档的彩色片按本单整模投料选档。有实际采购或多单合并采购时可填 `purchaseWeightKg`（kg）选档，本单仍按实际耗用的公斤数计费。已知供应商实价时可改为单独填写 `materialPrice`（元/kg） |
| 回收与生产费 | `scrapPrice` 废料回收元/kg，`shiftCost` 每班生产费用元/班。无回收收入填 0 |
| 班费 | `shiftBilling` 填 `prorated`（按工时分摊，默认）或 `whole`（不足一班按整班） |
| 包装与其他费用 | `boxCapacity` 件/箱和 `boxPrice` 元/箱成对填写。另可填 `loadingCost` 装运费、`moldCost` 模具费和 `otherCost` 其他费用，单位元/单 |
| 税点与目标净利 | `taxPercent` 填本单税点百分数。目标净利可选 `targetProfit`（元/单）或 `targetProfitPerShift`（元/计费班）。两项都留空即算保本价 |
| 客户出价 | `sellingPrice` 填客户提出的含税元/件，用于估算材料毛利、整单及每计费班利润 |
| 我方对客价 | `offerTaxedUnit` 填我方确定的含税元/件，最多四位小数。复制给客户的金额只取此价 × 交货件数 |

成品率按本单试模数据或裁切投影填写。投影面积可包含留在成品上的口沿。输入 0.73 时须确认指 0.73% 还是 73%。选 73% 时直接填 `yieldPercent: 73`。确为 0.73% 时，在订单中同时填 `yieldPercent: 0.73` 和 `confirmedYieldPercent: 0.73`。手填大于 0 且不超过 1 的百分数均须核对。

每个方向上的模具尺寸为「本方向件数 × 产品尺寸 ＋（件数 − 1）× 件间净距 ＋ 两边留量」。由排模得到的拉片长等于模具长，拉片宽等于模具宽加 40 mm。自动排模在设备和常规版上限内取最多穴数，同穴数时优先取模具面积较小的方向。推算尺寸供报价估算，已知实测拉片时可直接填写长宽。

生产模数为交货件数除以每模件数后向上取整。投料和工时按全部生产模数计算。按克重核算时，将实际产出件数乘单件克重，再除以成品率求投料。按拉片核算时，将每张的面积、原片厚度和比重换算为每模公斤数，再乘模数。末模多产计入成品，仅边角废料计回收收入。销售、装箱和报价总额按交货件数计算。

整单成本为原料采购减废料回收收入，加班费与本单其他费用。每班目标净利乘计费班次后，计入整单目标。例如耗时 2.5 班，按工时计 2.5 班，按整班计 3 班。保本价或目标价按元/件向上取四位小数。用该单价除以成品单件克重得元/克，再乘 1000 得元/公斤。含税价和未税价分别折算。

网页登录后切换到「工位机报价」。内置设备的模具最大长 860 mm、宽 760 mm，常规版长最多 600 mm。换设备时在自己的参数表 `station_machine` 中填写 `max_mold_length_mm` 和 `max_mold_width_mm`。聊天和网页都用这台设备的上限校验排模。大版可用到设备上限，常规自动排模同时受 600 mm 和设备长度限制。设备上限约束模具，推算拉片宽仍为模具宽加 40 mm。「仅计算排模与拉片」只需填写排模资料。

填写客户出价后，材料毛利为客户未税收入减材料净成本，整单利润再扣所填生产和其他费用。装运费留空时，利润和对客报价均注明未计装运费。填写「我方对客价」并计算后可复制客户报价。网页在本机浏览器保存当前一份草稿，重新打开会用当前参数重算已完成报价。「新建报价」可清空这份草稿。

在技能目录运行 `node scripts/station-quote.cjs 订单.json`，也可用 `-` 从标准输入传入 JSON。使用自有参数时运行 `node scripts/station-quote.cjs 订单.json 参数.json`。只算排模时用 `node scripts/station-quote.cjs --layout 排模.json`，末尾同样可指定自有参数文件。
