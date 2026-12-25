import { createContext, useContext, useEffect } from "react";
import { act, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useSearchParams } from "react-router";
import { expect, it, vi } from "vitest";
import { Tabs, TabsContent, TabsKeepAlive } from "@/components/ui/Tabs";
import { useTabSearchParams } from "./UseTabSearchParams";
import { useTabShown } from "./UseTabShown";

/** 每次画上去的字都报一遍：退场多久取决于机器快慢，等它退完再看就晚了。 */
const Drawn = createContext<(name: string, text: string) => void>(() => {});

function Page({ name }: { name: string }) {
  const [params] = useTabSearchParams();
  const shown = useTabShown();
  const report = useContext(Drawn);
  const text = `${params.get("item") ?? "无"}${shown ? "" : "（收起）"}`;
  useEffect(() => report(name, text), [report, name, text]);
  return <p data-testid={name}>{text}</p>;
}

/** 页签写在 `tab` 参数里，每一页再各带自己的 `item`。 */
function Harness() {
  const [params] = useSearchParams();
  return (
    <Tabs value={params.get("tab")!}>
      <TabsContent value="a">
        <Page name="a" />
      </TabsContent>
      <TabsKeepAlive value="b">
        <Page name="b" />
      </TabsKeepAlive>
      <TabsContent value="c">
        <Tabs value="inner">
          <TabsKeepAlive value="inner">
            <Page name="c" />
          </TabsKeepAlive>
        </Tabs>
      </TabsContent>
    </Tabs>
  );
}
const text = (name: string) => screen.queryByTestId(name)?.textContent;

it("切走以后停在离开时的参数上，退场途中与收起的都不跟着别的页签变", async () => {
  const router = createMemoryRouter([{ path: "/", element: <Harness /> }], {
    initialEntries: ["/?tab=a&item=1"],
  });
  const go = (search: string) => act(() => router.navigate(search));
  const report = vi.fn<(name: string, text: string) => void>();
  const drawn = (name: string) =>
    report.mock.calls.filter(([page]) => page === name).map(([, shown]) => shown);
  render(
    <Drawn value={report}>
      <RouterProvider router={router} />
    </Drawn>
  );
  expect(text("a")).toBe("1");
  await go("/?tab=b&item=2");
  expect(text("b")).toBe("2");
  await go("/?tab=c&item=3");
  // 收起以后仍留在页面上，停在离开时那一份。
  expect(text("b")).toBe("2（收起）");
  expect(text("c")).toBe("3");
  await go("/?tab=b&item=4");
  expect(text("b")).toBe("4");
  // 退场途中画的是离开时那一份；套在里面的页签跟着外面的一起算收起。
  expect(drawn("a")).toEqual(["1", "1（收起）"]);
  expect(drawn("c")).toEqual(["3", "3（收起）"]);
});
