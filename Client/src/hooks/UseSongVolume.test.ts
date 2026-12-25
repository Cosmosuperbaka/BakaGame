import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { onPreferencesChanged } from "@/lib/PreferenceBus";
import { SONG_VOLUME_KEY } from "@/lib/Storage";
import { useSongVolume } from "./UseSongVolume";

const mount = () => renderHook(() => useSongVolume()).result;

beforeEach(() => window.localStorage.removeItem(SONG_VOLUME_KEY));
afterEach(() => vi.restoreAllMocks());

it("房间与盖在上面的回放调的是同一份音量", () => {
  const room = mount();
  const replay = mount();
  act(() => replay.current[1](0.2));
  expect(room.current[0]).toBe(0.2);
  expect(window.localStorage.getItem(SONG_VOLUME_KEY)).toBe("0.2");
  act(() => room.current[1](7));
  expect(replay.current[0]).toBe(1);
});

it("改动才通知同步，值没变不重复通知", () => {
  const volume = mount();
  const changed = vi.fn();
  const stop = onPreferencesChanged(changed);
  act(() => volume.current[1](0.4));
  act(() => volume.current[1](0.4));
  expect(changed).toHaveBeenCalledTimes(1);
  stop();
});

it("浏览器禁用本地存储时照样能调，只是记不住", () => {
  vi.spyOn(window.localStorage, "getItem").mockImplementation(() => {
    throw new Error("禁用");
  });
  vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
    throw new Error("禁用");
  });
  const volume = mount();
  act(() => volume.current[1](0.3));
  expect(volume.current[0]).toBe(0.3);
});
