import * as SecureStore from "expo-secure-store";
import type { StateStorage } from "zustand/middleware";

export const secureStorage: StateStorage = {
  getItem: async (key) => {
    try {
      return await SecureStore.getItemAsync(key);
    } catch {
      return null;
    }
  },
  setItem: async (key, value) => {
    try {
      await SecureStore.setItemAsync(key, value);
    } catch {
      // Ignore transient keystore write failures
    }
  },
  removeItem: async (key) => {
    try {
      await SecureStore.deleteItemAsync(key);
    } catch {
      // Ignore transient keystore delete failures
    }
  },
};
