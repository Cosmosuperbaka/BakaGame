import { expect, it, vi } from "vitest";
import { canDecodeFormat, canDecodeQuality } from "./SongAudioQuality";

it("只支持 MP3 的设备也能选择较高档，拿到实际文件后仍检查具体编码", () => {
  const canPlay = vi
    .spyOn(HTMLMediaElement.prototype, "canPlayType")
    .mockImplementation((mime) => (mime === "audio/mpeg" ? "probably" : ""));
  try {
    expect(canDecodeQuality("higher")).toBe(true);
    expect(canDecodeFormat("higher", "mp3")).toBe(true);
    expect(canDecodeFormat("higher", "m4a")).toBe(false);
    expect(canDecodeQuality("lossless")).toBe(false);
    expect(canDecodeQuality("dolby")).toBe(false);
  } finally {
    canPlay.mockRestore();
  }
});
