# 台球桌参考包（9-ball / 8-ball）

用于台球练习 app 的桌面尺寸、比例、摆球坐标和俯视图。9-ball 和 8-ball 用同一种球桌，只有摆球不同。

## 先看这几条

1. 程序读 `geometry/*.json`，不要从图片里量坐标。
2. 画背景用 `images/clean/*_empty_*`，球由程序自己画。
3. 换桌型时，球和袋口的尺寸**不变**，只有台面变。不要把 9 ft 的图整体缩小当 8 ft 用。

## 文件

| 位置 | 内容 |
|---|---|
| `geometry/table_9ft.json`、`table_8ft.json`、`table_8ft-home.json` | 台面、cushion 顶点、袋口、sights、spot、三种摆球坐标 |
| `specs/specifications.csv` | 每项尺寸的取值（inch / mm）、允许范围、依据 |
| `specs/ratios.csv` | 三种桌型的比例 |
| `images/clean/` | 无标注、背景透明，20 px/inch，图边就是外框 |
| `images/annotated/` | 带尺寸标注，三种桌型同一比例尺 |
| `images/pockets/` | 角袋、中袋放大图 |
| `viewer/pool-table-viewer.html` | 可切换的查看页，浏览器直接打开；里面的 `geo()` 是几何生成代码 |

图片都有 SVG 和 PNG。文件名格式：`桌型_摆球_风格`，例如 `9ft_8ball_game.png`。风格 `real` 是写实图（不是照片），`game` 是 2D 游戏版。

## 桌型

| | 9 ft | 8 ft | 8 ft 家用 |
|---|---|---|---|
| 台面（nose 到 nose） | 100 × 50 in | 92 × 46 in | 88 × 44 in |
| mm | 2540 × 1270 | 2336.8 × 1168.4 | 2235.2 × 1117.6 |
| 外框（rail 6 in） | 112 × 62 in | 104 × 58 in | 100 × 56 in |
| 球直径 ÷ 台面宽 | 4.50% | 4.89% | 5.11% |
| 依据 | WPA | WPA | 常见家用尺寸，非 WPA |

## 坐标系和换算

- 单位 inch，乘 0.0254 得到米。
- 原点是左上角两条 cushion nose 线的交点，x 沿长边向右，y 沿短边向下。左边是 head，右边是 foot。
- `clean` 图的像素换算：`px = (x + 6) * 20`，`py = (y + 6) * 20`。
- 任意屏幕宽度：`scale = 画布宽 / (L + 12)`，x 和 y 用同一个 scale。

## 几何规则

L 为台面长，W 为台面宽，D = 2.25 为球直径。

- head spot `(L/4, W/2)`，foot spot `(3L/4, W/2)`。
- 角袋 nose 尖到角点的距离：`4.5 / √2 = 3.182`。
- 角袋 cushion 后缘向袋口方向多伸出 `2 / tan(38°) = 2.560`；中袋后缘向远离袋口方向收回 `2 / tan(76°) = 0.499`。
- 角袋 shelf：从袋口连线中点沿 45° 到落袋孔边缘，1.5 in。中袋 shelf：3/16 in。
- sights：长边在 L/8 的倍数处（中袋位置没有），短边在 W/4 的倍数处，中心离 nose 3 11/16 in。

## 摆球

相邻两排间距 `D × √3/2 = 1.9486`，同排间距 D，球与球刚好相切。

| JSON 里的名字 | 摆法 |
|---|---|
| `9ball-wpa2025` | 菱形，9 号在 foot spot，1 号朝 head 方向 |
| `9ball-traditional` | 菱形，1 号在 foot spot，9 号在中间（APA 也是这样） |
| `8ball` | 三角形，顶球在 foot spot，8 号在第三排中间，后排两角一颗全色一颗花色 |

其余球号的位置是示例，可以随机。

## 做物理模拟时注意

- nose 高 1.429 in，比球心（1.125 in）高。所以球碰 cushion 时，球心到 nose 线的水平距离是 **1.083 in**，不是半径 1.125 in。只做 2D 近似时用 1.125 即可。
- JSON 里的 nose 尖是理想尖角，实际球桌包了台呢，会略圆。
- 袋口和 shelf 对进球判定影响很大。要模拟某张具体的球桌，请实测后替换。
- 摩擦、恢复系数等物理参数不在这个包里。

## 哪些是规格，哪些是选的

- **WPA 规格值：** 9 ft 和 8 ft 台面、球直径、切角、sights。袋口取允许范围的下限。
- **在 WPA 范围内选的值：** rail 宽 6、cushion 宽 2、角袋 shelf 1.5、中袋 shelf 3/16。
- **绘图取值，规格未给：** 落袋孔半径（角袋 2.4、中袋 2.25）。
- **只影响外观：** 颜色、木纹、母球位置。

## 来源

- WPA 器材规格：https://www.poolroom.com/tournament-table-equipment-specifications/
- WPA 规则（2025-09-15 生效）：https://www.hkbilliardsports.org.hk/wp-content/uploads/2026/03/2025.09.15-WPA-Rules-WPA-Regs-NP.pdf
- APA 摆球规则：https://rules.poolplayers.com/game-rules/racking/
