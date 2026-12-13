import { SPECIAL_THANKS } from "@/data/CreditsContent";
import type { ContributingCompany, CoreTechEntry, CreditDependency } from "@/lib/Credits";
import { CreditsDependencies } from "./CreditsDependencies";
import { CreditsDisclaimer } from "./CreditsDisclaimer";
import { CreditsModels } from "./CreditsModels";
import { CreditsTechStack } from "./CreditsTechStack";
import { CreditsThanks } from "./CreditsThanks";

/**
 * 开源致谢标签：固定顺序——参与开发的大模型、特别鸣谢与紧随其后的非官方声明、核心技术栈、字体许可与依赖清单。
 * 鸣谢紧跟模型名单：两者都是「谁帮我们把这个项目做出来」，技术栈与依赖才是「用什么做的」。
 * 分区标题负责建立层级，不再写说明段；依赖清单一级只展示主包，
 * 点击后由页面打开二级抽屉继续下钻。
 */
export function CreditsPanel({
  dependencies,
  models,
  techStack,
  onSelectDependency,
}: {
  dependencies: readonly CreditDependency[];
  models: readonly ContributingCompany[];
  techStack: readonly CoreTechEntry[];
  /** 打开某个主包的依赖详情，传包名。 */
  onSelectDependency: (name: string) => void;
}) {
  return (
    <div className="space-y-8">
      <CreditsModels models={models} />
      <CreditsThanks entries={SPECIAL_THANKS} />
      <CreditsDisclaimer />
      <CreditsTechStack techStack={techStack} dependencies={dependencies} />
      <section aria-labelledby="credits-fonts-heading">
        <h2 id="credits-fonts-heading" className="text-base font-semibold">
          字体许可
        </h2>
        <ul className="mt-3 space-y-2 text-sm">
          <li>
            <a
              href="/assets/fonts/lxgw-neo/IPA.txt"
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-4"
            >
              霞鹜新致宋 Plus 与新晰黑 Plus · IPA 许可及原版字体替换说明
            </a>
          </li>
          <li>
            <a
              href="/assets/fonts/lxgw-wenkai/OFL.txt"
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-4"
            >
              霞鹜文楷与文楷等宽 · SIL 开放字体许可
            </a>
          </li>
        </ul>
      </section>
      <CreditsDependencies dependencies={dependencies} onSelect={onSelectDependency} />
    </div>
  );
}
