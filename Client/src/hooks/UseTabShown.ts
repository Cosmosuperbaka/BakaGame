import { createContext, useContext } from "react";

/** 由 `ui/Tabs` 填写。 */
export const TabShownContext = createContext(true);

/** 所在的页签是不是正开着，外面还套着页签的也要开着；退场途中与收起以后为假。不在页签里恒为真。 */
export const useTabShown = () => useContext(TabShownContext);
