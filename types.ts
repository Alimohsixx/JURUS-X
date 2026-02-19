
export enum ConnectionStatus {
  IDLE = 'IDLE',
  CONNECTING = 'CONNECTING',
  CONNECTED = 'CONNECTED',
  ERROR = 'ERROR'
}

export interface TranscriptionEntry {
  role: 'user' | 'jarvis';
  text: string;
  timestamp: number;
}

export interface SystemSettings {
  language: string;
  pitch: number;
  rate: number;
  voiceName: 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';
  customPrompt: string;
  useBrowserTTS: boolean;
}
