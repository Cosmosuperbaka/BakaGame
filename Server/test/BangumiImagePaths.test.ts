import { expect, test } from "bun:test";
import { bangumiImageUrl } from "../src/infrastructure/BangumiImagePaths";

const OFFICIAL = "https://lain.bgm.tv";
const BASE = "https://img.example.com";
const onImageHost = (path: string) => bangumiImageUrl(`${OFFICIAL}${path}`, BASE);

test("按图的形状挑档位：封面 r200、角色大图 r400、方格图与认不出的保持原路径", () => {
  expect(onImageHost("/pic/cover/l/c9/f0/8_wK0z3.jpg")).toBe(
    `${BASE}/r/200/pic/cover/l/c9/f0/8_wK0z3.jpg`
  );
  expect(onImageHost("/pic/crt/l/b1/9c/87968_crt_z9LaF.jpg?r=1")).toBe(
    `${BASE}/r/400/pic/crt/l/b1/9c/87968_crt_z9LaF.jpg?r=1`
  );
  expect(onImageHost("/pic/crt/g/b1/9c/87968_crt_z9LaF.jpg")).toBe(
    `${BASE}/pic/crt/g/b1/9c/87968_crt_z9LaF.jpg`
  );
  expect(onImageHost("/pic/cover/m/x.jpg")).toBe(`${BASE}/pic/cover/m/x.jpg`);
});

test("已经带缩放档或已经是图床地址的，换成同一档，不会叠加", () => {
  const expected = `${BASE}/r/200/pic/cover/l/x.jpg`;
  expect(onImageHost("/r/800/pic/cover/l/x.jpg")).toBe(expected);
  expect(bangumiImageUrl(`${BASE}/pic/cover/l/x.jpg`, BASE)).toBe(expected);
  expect(bangumiImageUrl(expected, `${BASE}/`)).toBe(expected);
});

test("别的站点、认不出的内容与没配图床时原样返回，空值没有地址", () => {
  expect(bangumiImageUrl("https://other.example/x.jpg", BASE)).toBe("https://other.example/x.jpg");
  expect(bangumiImageUrl(`${BASE}.evil.example/pic/cover/l/x.jpg`, BASE)).toBe(
    `${BASE}.evil.example/pic/cover/l/x.jpg`
  );
  expect(bangumiImageUrl("不是地址", BASE)).toBe("不是地址");
  expect(bangumiImageUrl(`${OFFICIAL}/pic/cover/l/a.jpg`, "")).toBe(
    `${OFFICIAL}/pic/cover/l/a.jpg`
  );
  for (const empty of ["", null, undefined, 7])
    expect(bangumiImageUrl(empty, BASE)).toBeUndefined();
});
