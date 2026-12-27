import { contextBridge, ipcRenderer } from 'electron';

export interface OverlayRenderPayload {
  isPreview: boolean;
  blockId: string | null;
  blockName: string;
  matchedTarget: string;
  targetType: 'website' | 'app';
  stateLabel: string;
  detailText: string;
  canStartSession: boolean;
  sessionDurationMinutes: number;
  previewSecondsLeft?: number;
}

contextBridge.exposeInMainWorld('ironcladOverlay', {
  startSession: (blockId: string) => ipcRenderer.invoke('ironclad:overlay-start-session', blockId),
  openMain: () => ipcRenderer.invoke('ironclad:overlay-open-main'),
  dismissPreview: () => ipcRenderer.invoke('ironclad:overlay-dismiss-preview'),
  onUpdate: (callback: (payload: OverlayRenderPayload) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: OverlayRenderPayload) => {
      callback(data);
    };
    ipcRenderer.on('ironclad:overlay-data', handler);
    return () => {
      ipcRenderer.removeListener('ironclad:overlay-data', handler);
    };
  },
});
