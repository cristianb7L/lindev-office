"use client";
import { useSyncExternalStore } from "react";
import { getStorageMode, subscribeStorageMode } from "./storage-provider";
export function useStorageMode() {
  return useSyncExternalStore(subscribeStorageMode, getStorageMode, () => "local" as const);
}
