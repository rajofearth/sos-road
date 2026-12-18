import { createContext, useContext } from 'react';

export interface ShellActions {
  openDevices: () => void;
  openHazards: () => void;
  openSettings: () => void;
}

const ShellActionsContext = createContext<ShellActions | null>(null);

export const ShellActionsProvider = ShellActionsContext.Provider;

export function useShellActions(): ShellActions | null {
  return useContext(ShellActionsContext);
}
