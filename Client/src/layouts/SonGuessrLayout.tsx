import { initSonGuessrWs, useSonGuessrStore } from "@/stores/UseSonGuessrStore";
import { SongSoundBridge } from "@/components/songuessr/SongSoundBridge";
import { GameLayout } from "@/layouts/GameLayout";

function SonGuessrLayout() {
  const toasts = useSonGuessrStore((state) => state.toasts);
  const serverRestart = useSonGuessrStore((state) => state.serverRestart);
  const connected = useSonGuessrStore((state) => state.connected);
  const inRoom = useSonGuessrStore((state) => state.roomId !== null);
  return (
    <GameLayout
      init={initSonGuessrWs}
      soundBridge={<SongSoundBridge />}
      toasts={toasts}
      toastActions={useSonGuessrStore.getState()}
      serverRestart={serverRestart}
      connected={connected}
      inRoom={inRoom}
    />
  );
}

export default SonGuessrLayout;
