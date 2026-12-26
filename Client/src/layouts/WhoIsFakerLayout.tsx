import { initWhoIsFakerWs, useWhoIsFakerStore } from "@/stores/UseWhoIsFakerStore";
import { FakerSoundBridge } from "@/components/whoisfaker/FakerSoundBridge";
import { GameLayout } from "@/layouts/GameLayout";

function WhoIsFakerLayout() {
  const toasts = useWhoIsFakerStore((state) => state.toasts);
  const serverRestart = useWhoIsFakerStore((state) => state.serverRestart);
  const connected = useWhoIsFakerStore((state) => state.connected);
  const inRoom = useWhoIsFakerStore((state) => state.roomId !== null);
  return (
    <GameLayout
      init={initWhoIsFakerWs}
      soundBridge={<FakerSoundBridge />}
      toasts={toasts}
      toastActions={useWhoIsFakerStore.getState()}
      serverRestart={serverRestart}
      connected={connected}
      inRoom={inRoom}
    />
  );
}

export default WhoIsFakerLayout;
