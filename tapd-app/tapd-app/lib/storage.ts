/**
 * TAPD — Small key/value storage helper
 * SecureStore on phones, localStorage on web, memory fallback otherwise.
 */
import { Platform } from "react-native";

const memory: Record<string, string> = {};

export async function getItem(key: string): Promise<string | null> {
  if (Platform.OS === "web") {
    try {
      return window.localStorage.getItem(key) ?? memory[key] ?? null;
    } catch {
      return memory[key] ?? null;
    }
  }
  try {
    const SecureStore = require("expo-secure-store");
    const v = await SecureStore.getItemAsync(key);
    return v ?? memory[key] ?? null;
  } catch {
    return memory[key] ?? null;
  }
}

export async function setItem(key: string, value: string): Promise<void> {
  if (Platform.OS === "web") {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      memory[key] = value;
    }
    return;
  }
  try {
    const SecureStore = require("expo-secure-store");
    await SecureStore.setItemAsync(key, value);
  } catch {
    memory[key] = value;
  }
}

export async function removeItem(key: string): Promise<void> {
  delete memory[key];
  if (Platform.OS === "web") {
    try {
      window.localStorage.removeItem(key);
    } catch {}
    return;
  }
  try {
    const SecureStore = require("expo-secure-store");
    await SecureStore.deleteItemAsync(key);
  } catch {}
}
