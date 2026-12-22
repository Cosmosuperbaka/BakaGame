# 赛事系列审核：带出处的示例

`CEEAuditedSeriesReviewed.example.json` 只用于验证导入和复核流程。不接入生产默认题库，不是 Bangumi 数据集或全量作品归属表，也不根据缺少条目推断不同系列。此文件逐条核对少量公开资料，仅保存公开条目编号、本地系列键、关系判定和出处链接，没有复制角色描述、画面、音频或本地数据库。比赛回归所用虚构角色和规则场景另放，不当成真实作品事实。

| 角色与条目编号 | 本示例裁决 | 核对依据 |
| --- | --- | --- |
| [时崎狂三 19529](https://bangumi.tv/character/19529) | `date-a-live` | 动画[第三季](https://date-a-live-anime.com/character/character_kurumi.html)、[第四季](https://date-a-live4th-anime.com/character/kurumi.html)角色页均列出本人。 |
| [星宫六喰 44333](https://bangumi.tv/character/44333) | `date-a-live` | 动画[第四季](https://date-a-live4th-anime.com/character/mukuro.html)、[第五季](https://date-a-live5th-anime.com/character/mukuro.php)角色页均列出本人；不同季亦使用同一系列键。 |
| [远坂凛 10596](https://bangumi.tv/character/10596) | `fate-stay-night`；不因《幸运星 OVA》获得 `lucky-star` | [Fate 官方角色页](https://www.fatestaynightusa.com/ubw/chara/)确认其 Fate/stay night 归属；[Bangumi 的《幸运星 OVA》角色表](https://bangumi.tv/subject/13557/characters)将其标为客串。本示例只排除这条客串关系，不根据该列表推断镜头情节。 |
| [初音未来 10452](https://bangumi.tv/character/10452) | 《幸运星 OVA》关系不参与归属，本示例未给其分配主系列 | [Bangumi OVA 角色表](https://bangumi.tv/subject/13557/characters)标注客串。[获授权商品厂商的说明](https://www.goodsmile.info/en/product/2349/)明确该形象是柊镜扮作初音未来；[Crypton 官方角色页](https://piapro.net/intl/en_character.html)可核对初音本身的角色身份。不在本样例中把跨媒体项目硬合并为唯一动画系列。 |
| [柊镜 1667](https://bangumi.tv/character/1667) | `lucky-star` | [京都动画 TV 作品页](https://www.kyotoanimation.co.jp/works/luckystar/)与[正版 OVA 配信页的演职员资料](https://www.b-ch.com/titles/2502/)均列出其本名。 |

`main` 表示可据此归入本例定义的系列，并不等于「每一季都是第一主角」；`cameo` 只是否定一条归属依据，不否定该角色可能有独立、已核实的主系列。缺失或仍有实质冲突的归属应保留未核定，不能据此加同系列分或建立作品 BP。导入前应确认赛事约定的系列边界和题库覆盖。
