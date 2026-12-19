import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";

function TypographySpecimen() {
  const [density, setDensity] = useState<"comfortable" | "compact">("comfortable");
  return (
    <div className="scroll-fade-y h-dvh bg-background px-6 py-10 text-foreground md:px-10">
      <div className="mx-auto max-w-3xl space-y-10">
        <header>
          <p className="font-mono text-2xs tracking-widest text-muted-foreground">
            FOUNDATIONS / TYPE
          </p>
          <h1 className="mt-2 text-3xl font-semibold sm:text-4xl">字体角色 · BakaGame</h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            正文、说明与表单走正文层；标题、强调与列标题走标题层；按钮、标签页与徽章走控件层；房间号、哈希与时间戳走数据层。每层落到哪款字体由主题决定，切换主题对照着看。
          </p>
        </header>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold">正文与说明</h2>
          <p className="text-sm leading-6">
            这是一段普通正文，用来检查长句的阅读节奏与字距。段落里的
            <strong>关键结论</strong>
            会切到标题层，和周围的正文形成层级；正文本身不靠加粗承担全部信息。
          </p>
          <p className="text-sm leading-6 text-muted-foreground">
            “Who is Faker” 和「谁是卧底」是同一个游戏。房间里有 8 位玩家，正在等待……
          </p>
          <p className="text-lg leading-8">
            夜空に浮かぶ星たち、静寂を切り裂いていく。浮现在夜空中的群星点点，将这无尽的寂静一点点撕裂开来。
          </p>
        </section>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              小布丁与 Alice 的房间
              <Badge variant="subtle">等待中</Badge>
            </CardTitle>
            <CardDescription>
              房间号 <span className="font-mono">4821</span> · 创建于 21:40
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm leading-6 text-muted-foreground">
            <p className="font-sans">玩家 8 / 12 · Alice、Bob 和小布丁已准备</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm">加入房间</Button>
              <Button size="sm" variant="outline">
                复制链接
              </Button>
              <Button size="sm" variant="ghost">
                返回大厅
              </Button>
            </div>
          </CardContent>
        </Card>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold">控件与表单</h2>
          <div className="flex flex-wrap items-center gap-3">
            <Button>开始游戏</Button>
            <Button variant="secondary">取消准备</Button>
            <Button variant="outline">查看规则</Button>
            <Button variant="link">关于 BakaGame</Button>
          </div>
          <SegmentedControl
            aria-label="信息密度"
            value={density}
            onValueChange={setDensity}
            options={[
              { value: "comfortable", label: "舒适" },
              { value: "compact", label: "紧凑" },
            ]}
          />
          <div className="grid gap-2">
            <Label htmlFor="typography-nickname">昵称</Label>
            <Input id="typography-nickname" defaultValue="小布丁" />
            <p className="text-xs text-muted-foreground">这个输入框和帮助文字走正文层。</p>
          </div>
          <Tabs defaultValue="body">
            <TabsList>
              <TabsTrigger value="body">正文</TabsTrigger>
              <TabsTrigger value="data">数据</TabsTrigger>
            </TabsList>
            <TabsContent value="body" className="pt-4">
              <p className="text-sm leading-6 text-muted-foreground">
                标签页的标签走控件层，内容回到正文层。
              </p>
            </TabsContent>
            <TabsContent value="data" className="pt-4">
              <p className="font-mono text-sm text-muted-foreground">
                room=4821 · v1.9.5 · d5cbfc43
              </p>
            </TabsContent>
          </Tabs>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold">标题与密集标注</h2>
          {["text-xs", "text-sm", "text-base", "text-lg"].map((size) => (
            <div key={size} className={size}>
              <p className="font-serif">房间内有 8 位玩家，正在等待房主开始游戏。</p>
              <p className="font-sans">房间内有 8 位玩家，正在等待房主开始游戏。</p>
            </div>
          ))}
          <div className="space-y-1 text-sm">
            <p className="font-serif">创建房间 · 玩家设置 · 开源致谢</p>
            <p className="font-ui font-medium">创建房间 · 玩家设置 · 开源致谢</p>
            <p className="font-semibold">创建房间 · 玩家设置 · 开源致谢</p>
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold">中英文字重</h2>
          {[
            ["正文", "font-normal"],
            ["正文强调", "font-medium"],
            ["控件", "font-ui font-medium"],
            ["小标题", "font-semibold"],
            ["主标题", "font-bold"],
          ].map(([label, weight]) => (
            <div key={label} className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span className="w-16 text-xs text-muted-foreground">{label}</span>
              <span className={weight}>小布丁与 Alice 的房间</span>
              <span className={`text-xs ${weight}`}>准备就绪 8 / 12</span>
            </div>
          ))}
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold">表格</h2>
          <div className="overflow-x-auto rounded-md border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">玩家</th>
                  <th className="px-3 py-2 text-right font-medium">得分</th>
                  <th className="px-3 py-2 text-right font-medium">身份</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { name: "小布丁", score: 12, role: "平民" },
                  { name: "Kanade", score: 9, role: "卧底" },
                ].map((row) => (
                  <tr key={row.name} className="border-b border-border/60 last:border-b-0">
                    <th scope="row" className="px-3 py-2 text-left font-medium">
                      {row.name}
                    </th>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{row.score}</td>
                    <td className="px-3 py-2 text-right">{row.role}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            列标题走标题层；行标题装的是玩家名，与单元格一样走正文层，拉丁名字不会比中文名字又大又重；得分走数据层。
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-semibold">数据</h2>
          <p className="font-mono text-sm text-muted-foreground">
            房间号 4821 · QQ 12345678 · v1.9.5 · d5cbfc43 · 2026-10-25 21:40
          </p>
          <p className="text-sm leading-6">
            数据走等宽的数据层，正文里的时间与编号不会跟着正文字体的节奏摆动。
          </p>
        </section>
      </div>
    </div>
  );
}

const meta = {
  title: "基础规则/字体角色",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Roles: Story = {
  name: "四层字体",
  render: () => <TypographySpecimen />,
};
