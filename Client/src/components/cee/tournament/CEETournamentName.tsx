import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/Utils";
import "./CEETournament.css";

/** 写成一行有几个字宽：汉字一个字，字母与数字约六成。 */
const widthOf = (name: string) =>
  [...name].reduce((width, letter) => width + (letter < "\u0300" ? 0.6 : 1), 0);

/**
 * 大字写的名字：放不下时先缩小一点，还放不下才折行，三四个字的名字不从中间断开。
 * 按所在那一格的宽度算，格子的宽不能反过来由名字撑出来。
 */
export function CEETournamentName({
  name,
  className,
  inline = false,
  children,
}: {
  name: string;
  /** 放得下时的字号；不写就跟着外面的。 */
  className?: string;
  /** 和比分、皇冠并排在一行里：占地跟着名字走，挤不下时再收窄。 */
  inline?: boolean;
  /** 跟在名字后面的标记。 */
  children?: ReactNode;
}) {
  const width = widthOf(name);
  return (
    <span
      className={cn("cee-name block font-serif font-semibold", className)}
      // 字宽是估出来的，多留四分之一个字。
      style={inline ? { width: `${width + 0.25}em` } : undefined}
    >
      <span
        className="cee-name-text block text-balance break-words"
        style={{ "--cee-name-width": width } as CSSProperties}
      >
        {name}
        {children}
      </span>
    </span>
  );
}
