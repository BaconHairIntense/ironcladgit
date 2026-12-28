import { contextBridge, ipcRenderer } from 'electron';
import type { AppStateSnapshot, ElectronAPI } from '../shared/types';

const electronAPI: ElectronAPI = {
  getState: () => ipcRenderer.invoke('ironclad:get-state'),
  saveBlock: (block) => ipcRenderer.invoke('ironclad:save-block', block),
  deleteBlock: (blockId) => ipcRenderer.invoke('ironclad:delete-block', blockId),
  toggleBlock: (blockId, enabled) => ipcRenderer.invoke('ironclad:toggle-block', blockId, enabled),
  startSession: (blockId) => ipcRenderer.invoke('ironclad:start-session', blockId),
  stopSession: (blockId) => ipcRenderer.invoke('ironclad:stop-session', blockId),
  updateLockConfig: (payload) => ipcRenderer.invoke('ironclad:update-lock', payload),
  generatePassphraseChallenge: () => ipcRenderer.invoke('ironclad:generate-passphrase'),
  verifyUnlock: (payload) => ipcRenderer.invoke('ironclad:verify-unlock', payload),
  startDelayUnlock: () => ipcRenderer.invoke('ironclad:start-delay-unlock'),
  restartDelayUnlock: () => ipcRenderer.invoke('ironclad:restart-delay-unlock'),
  cancelDelayUnlock: () => ipcRenderer.invoke('ironclad:cancel-delay-unlock'),
  lockNow: () => ipcRenderer.invoke('ironclad:lock-now'),
  updateSystemConfig: (partial) => ipcRenderer.invoke('ironclad:update-system', partial),
  listRunningProcesses: () => ipcRenderer.invoke('ironclad:list-processes'),
  forceSync: () => ipcRenderer.invoke('ironclad:force-sync'),
  testOverlay: () => ipcRenderer.invoke('ironclad:test-overlay'),
  relaunchAsAdmin: () => ipcRenderer.invoke('ironclad:relaunch-admin'),
  detectFirefoxPath: () => ipcRenderer.invoke('ironclad:detect-firefox'),
  onStateChange: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: AppStateSnapshot) => {
      callback(snapshot);
    };
    ipcRenderer.on('ironclad:state-changed', listener);
    return () => {
      ipcRenderer.removeListener('ironclad:state-changed', listener);
    };
  },
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);
