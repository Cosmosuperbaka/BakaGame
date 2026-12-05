import { useSyncExternalStore } from "react";
import { createExternalStore } from "@/lib/ExternalStore";

/** 云同步开关只属于本机：关闭后不再上传或读取云端，选项本身不参与同步。 */
export const CLOUD_SYNC_STORAGE_KEY = "bakagame:cloud-sync";

const syncEnabled = createExternalStore(true);
let syncInitialized = false;

function ensureSyncPreference(): void {
  if (syncInitialized) return;
  syncInitialized = true;
  // 首次读取可能发生在渲染期的 getSnapshot 里：只写值，不通知订阅者。
  try {
    syncEnabled.write(window.localStorage.getItem(CLOUD_SYNC_STORAGE_KEY) !== "0");
  } catch {
    syncEnabled.write(true);
  }
}

export function getCloudSyncEnabled(): boolean {
  ensureSyncPreference();
  return syncEnabled.get();
}

export function setCloudSyncEnabled(next: boolean): void {
  syncEnabled.write(next);
  syncInitialized = true;
  try {
    window.localStorage.setItem(CLOUD_SYNC_STORAGE_KEY, next ? "1" : "0");
  } catch {
    // 隐私模式写不进去：本次会话仍然生效。
  }
  syncEnabled.emit();
}

export function useCloudSyncEnabled(): boolean {
  return useSyncExternalStore(syncEnabled.subscribe, getCloudSyncEnabled, () => true);
}
