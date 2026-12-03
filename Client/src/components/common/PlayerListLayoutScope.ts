import { createContext } from "react";

/** 玩家栏自己的作用域，不读取 Motion 的内部 LayoutGroupContext。 */
export const PlayerListLayoutScope = createContext<string | undefined>(undefined);
