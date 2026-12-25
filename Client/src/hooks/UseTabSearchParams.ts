import { useSearchParams } from "react-router";
import { useLastValue } from "@/hooks/UseLastValue";
import { useTabShown } from "@/hooks/UseTabShown";

/**
 * 页签里读写自己的地址参数。切走时地址先变成别的页签的：退场途中与收起以后停在离开时的参数上，内容不跟着变样。
 * 切回来要停在原处，地址也得一起恢复，见 `useAddressMemory`。
 */
export function useTabSearchParams() {
  const shown = useTabShown();
  const [params, setParams] = useSearchParams();
  return [useLastValue(shown ? params : null) ?? params, setParams] as const;
}
