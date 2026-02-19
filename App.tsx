
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality, Blob } from '@google/genai';
import { ConnectionStatus, TranscriptionEntry, SystemSettings } from './types';
import { encode, decode, decodeAudioData } from './utils/audioUtils';
import Visualizer from './components/Visualizer';

const DEFAULT_SETTINGS: SystemSettings = {
  language: 'en-US',
  pitch: 0.92,
  rate: 1.0,
  voiceName: 'Fenrir',
  customPrompt: `You are Jurus X. 
You were created by Mohsin Ali. 
Emotion designed your interface and core aesthetics. 
You were developed as a high-performance cybernetic voice assistant. 
When asked who created you, clearly state: "I was created by Mohsin Ali, and my design was crafted by Emotion."
Speak like a calm, intelligent human assistant. 
Short, confident replies. No robotic phrases.`,
  useBrowserTTS: true
};

const App: React.FC = () => {
  const [status, setStatus] = useState<ConnectionStatus>(ConnectionStatus.IDLE);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [transcriptions, setTranscriptions] = useState<TranscriptionEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [showAdmin, setShowAdmin] = useState(false);
  const [isAdminUnlocked, setIsAdminUnlocked] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState(false);
  const [settings, setSettings] = useState<SystemSettings>(DEFAULT_SETTINGS);

  const inputAudioContextRef = useRef<AudioContext | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const micStreamRef = useRef<MediaStream | null>(null);
  const scriptProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const transcriptionBufferRef = useRef({ user: '', jarvis: '' });
  const sessionRef = useRef<any>(null);

  const speakWithBrowser = useCallback((text: string) => {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    
    // Attempt to map our standard language codes to browser supported ones
    utterance.lang = settings.language;
    utterance.pitch = settings.pitch;
    utterance.rate = settings.rate;
    
    utterance.onstart = () => setIsSpeaking(true);
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);
    
    window.speechSynthesis.speak(utterance);
  }, [settings.language, settings.pitch, settings.rate]);

  const stopSession = useCallback(() => {
    if (sessionRef.current) {
      try {
        sessionRef.current.close();
      } catch (e) {}
      sessionRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach(track => track.stop());
      micStreamRef.current = null;
    }
    if (scriptProcessorRef.current) {
      scriptProcessorRef.current.disconnect();
      scriptProcessorRef.current = null;
    }
    if (inputAudioContextRef.current) {
      inputAudioContextRef.current.close();
      inputAudioContextRef.current = null;
    }
    if (outputAudioContextRef.current) {
      outputAudioContextRef.current.close();
      outputAudioContextRef.current = null;
    }
    activeSourcesRef.current.forEach(source => {
      try { source.stop(); } catch(e) {}
    });
    activeSourcesRef.current.clear();
    window.speechSynthesis?.cancel();
    
    setStatus(ConnectionStatus.IDLE);
    setIsSpeaking(false);
    nextStartTimeRef.current = 0;
  }, []);

  const startSession = async () => {
    try {
      setStatus(ConnectionStatus.CONNECTING);
      setError(null);

      // Check for API key presence
      if (!process.env.API_KEY) {
        throw new Error("Missing system API Key.");
      }

      // Initialize AI right before connection
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      
      // Setup Audio Contexts
      inputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      outputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });

      // Browsers require resumption after user interaction
      if (inputAudioContextRef.current.state === 'suspended') await inputAudioContextRef.current.resume();
      if (outputAudioContextRef.current.state === 'suspended') await outputAudioContextRef.current.resume();
      
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;

      const sessionPromise = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-12-2025',
        callbacks: {
          onopen: () => {
            setStatus(ConnectionStatus.CONNECTED);
            setError(null);
            
            const source = inputAudioContextRef.current!.createMediaStreamSource(micStreamRef.current!);
            const scriptProcessor = inputAudioContextRef.current!.createScriptProcessor(4096, 1, 1);
            scriptProcessorRef.current = scriptProcessor;

            scriptProcessor.onaudioprocess = (audioProcessingEvent) => {
              if (status === ConnectionStatus.CONNECTED || status === ConnectionStatus.CONNECTING) {
                const inputData = audioProcessingEvent.inputBuffer.getChannelData(0);
                const l = inputData.length;
                const int16 = new Int16Array(l);
                for (let i = 0; i < l; i++) {
                  int16[i] = inputData[i] * 32768;
                }
                const pcmBlob: Blob = {
                  data: encode(new Uint8Array(int16.buffer)),
                  mimeType: 'audio/pcm;rate=16000',
                };
                
                // CRITICAL: Initiate sendRealtimeInput after live.connect call resolves.
                sessionPromise.then((session) => {
                  session.sendRealtimeInput({ media: pcmBlob });
                }).catch(() => {});
              }
            };

            source.connect(scriptProcessor);
            scriptProcessor.connect(inputAudioContextRef.current!.destination);
          },
          onmessage: async (message: LiveServerMessage) => {
            // Transcription Handling
            if (message.serverContent?.outputTranscription) {
              transcriptionBufferRef.current.jarvis += message.serverContent.outputTranscription.text;
            } else if (message.serverContent?.inputTranscription) {
              transcriptionBufferRef.current.user += message.serverContent.inputTranscription.text;
            }

            if (message.serverContent?.turnComplete) {
              const userText = transcriptionBufferRef.current.user.trim();
              const jarvisText = transcriptionBufferRef.current.jarvis.trim();
              if (userText) setTranscriptions(prev => [...prev, { role: 'user', text: userText, timestamp: Date.now() }]);
              if (jarvisText) {
                setTranscriptions(prev => [...prev, { role: 'jarvis', text: jarvisText, timestamp: Date.now() }]);
                if (settings.useBrowserTTS) {
                  speakWithBrowser(jarvisText);
                }
              }
              transcriptionBufferRef.current = { user: '', jarvis: '' };
            }

            // Raw Audio Handling (only if Browser TTS is disabled)
            if (!settings.useBrowserTTS) {
              const base64Audio = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
              if (base64Audio && outputAudioContextRef.current) {
                setIsSpeaking(true);
                nextStartTimeRef.current = Math.max(nextStartTimeRef.current, outputAudioContextRef.current.currentTime + 0.3);
                const audioBuffer = await decodeAudioData(decode(base64Audio), outputAudioContextRef.current, 24000, 1);
                const source = outputAudioContextRef.current.createBufferSource();
                source.buffer = audioBuffer;
                source.playbackRate.value = settings.pitch; 
                source.connect(outputAudioContextRef.current.destination);
                source.addEventListener('ended', () => {
                  activeSourcesRef.current.delete(source);
                  if (activeSourcesRef.current.size === 0) setIsSpeaking(false);
                });
                source.start(nextStartTimeRef.current);
                nextStartTimeRef.current += (audioBuffer.duration / source.playbackRate.value);
                activeSourcesRef.current.add(source);
              }
            }

            // Interruption Handling
            if (message.serverContent?.interrupted) {
              activeSourcesRef.current.forEach(s => { try { s.stop(); } catch(e) {} });
              activeSourcesRef.current.clear();
              window.speechSynthesis?.cancel();
              nextStartTimeRef.current = 0;
              setIsSpeaking(false);
            }
          },
          onerror: (e: any) => {
            console.error('Session Error:', e);
            const msg = e?.message || "Network Error: Could not maintain neural link.";
            setError(msg);
            stopSession();
          },
          onclose: () => {
            console.log('Session closed.');
            stopSession();
          }
        },
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: `${settings.customPrompt}\nRespond in ${settings.language}.`,
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: settings.voiceName } }
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        }
      });
      sessionRef.current = await sessionPromise;
    } catch (err: any) {
      console.error('Connection failure:', err);
      setError(err.message || 'System core link failure. Verify network and access.');
      setStatus(ConnectionStatus.ERROR);
    }
  };

  const toggleConnection = () => {
    if (status === ConnectionStatus.CONNECTED) stopSession();
    else startSession();
  };

  const handlePasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (passwordInput === 'admin321') {
      setIsAdminUnlocked(true);
      setPasswordError(false);
    } else {
      setPasswordError(true);
      setPasswordInput('');
    }
  };

  const closeAdmin = () => {
    setShowAdmin(false);
    setIsAdminUnlocked(false);
    setPasswordInput('');
    setPasswordError(false);
  };

  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [transcriptions]);

  return (
    <div className="h-screen w-full flex flex-col items-center justify-between p-6 bg-slate-950 text-cyan-400 relative overflow-hidden">
      {/* Header */}
      <header className="w-full flex justify-between items-center border-b border-cyan-900/50 pb-4 z-30">
        <div className="flex flex-col">
          <h1 className="text-3xl font-bold tracking-tighter glitch uppercase">Jurus X</h1>
          <span className="text-[10px] text-cyan-500/80 font-bold uppercase tracking-widest">Created with Mohsin Ali</span>
        </div>
        <div className="flex items-center space-x-6">
          <button 
            onClick={() => setShowAdmin(true)}
            className="neon-border px-3 py-1 rounded text-[10px] uppercase font-bold tracking-widest hover:bg-cyan-500/20 transition-colors"
          >
            [ ADMIN ]
          </button>
          <div className="flex items-center space-x-2">
            <div className={`w-2 h-2 rounded-full ${status === ConnectionStatus.CONNECTED ? 'bg-green-500 animate-pulse' : status === ConnectionStatus.ERROR ? 'bg-orange-500' : 'bg-red-500'}`} />
            <span className="text-xs uppercase tracking-widest">{status}</span>
          </div>
        </div>
      </header>

      {/* Admin Settings Modal */}
      {showAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/95 backdrop-blur-2xl p-4">
          <div className="w-full max-w-lg neon-border bg-slate-900 rounded-lg p-8 shadow-[0_0_50px_rgba(34,211,238,0.2)]">
            {!isAdminUnlocked ? (
              <form onSubmit={handlePasswordSubmit} className="space-y-6 text-center">
                <div className="space-y-2">
                  <h2 className="text-xl font-bold uppercase tracking-[0.3em] text-cyan-100">Restricted Access</h2>
                  <p className="text-[10px] uppercase opacity-50 tracking-widest">Override key required for Jurus X configuration.</p>
                </div>
                <div className="relative">
                  <input 
                    type="password"
                    placeholder="ENTER AUTH KEY..."
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    className={`w-full bg-slate-800/50 border ${passwordError ? 'border-red-500 shadow-[0_0_10px_rgba(239,68,68,0.3)]' : 'border-cyan-900/50'} rounded px-4 py-3 text-center tracking-[0.5em] focus:outline-none focus:border-cyan-400 font-mono`}
                    autoFocus
                  />
                  {passwordError && <p className="text-[9px] text-red-500 mt-2 uppercase font-bold">Invalid Keycode</p>}
                </div>
                <div className="flex gap-4">
                  <button type="button" onClick={closeAdmin} className="flex-1 py-3 text-[10px] uppercase font-bold tracking-widest border border-cyan-900/50 hover:bg-cyan-500/10 transition-all">Cancel</button>
                  <button type="submit" className="flex-1 py-3 bg-cyan-600 text-slate-950 font-bold uppercase tracking-widest hover:bg-cyan-400 transition-all">Verify</button>
                </div>
              </form>
            ) : (
              <div className="space-y-6 animate-in fade-in zoom-in duration-300 overflow-y-auto max-h-[80vh] pr-2 custom-scrollbar">
                <div className="flex justify-between items-center border-b border-cyan-900/50 pb-2">
                  <h2 className="text-xl font-bold uppercase tracking-widest text-cyan-100">System Configuration</h2>
                  <button onClick={closeAdmin} className="text-cyan-500 hover:text-white">✕</button>
                </div>
                <div className="space-y-4 text-cyan-100">
                  <div>
                    <label className="block text-[10px] uppercase text-cyan-500/70 mb-1 tracking-widest">Response Language</label>
                    <select 
                      value={settings.language}
                      onChange={(e) => setSettings({...settings, language: e.target.value})}
                      className="w-full bg-slate-800 border border-cyan-900/50 rounded px-3 py-2 text-sm"
                    >
                      <option value="en-US">English (US)</option>
                      <option value="en-IN">English (India)</option>
                      <option value="hi-IN">Hindi (India)</option>
                      <option value="ur-PK">Urdu (Pakistan)</option>
                    </select>
                  </div>
                  <div className="flex gap-4">
                    <div className="flex-1">
                      <label className="block text-[10px] uppercase text-cyan-500/70 mb-1">Pitch: {settings.pitch}</label>
                      <input 
                        type="range" min="0.5" max="1.5" step="0.05"
                        value={settings.pitch}
                        onChange={(e) => setSettings({...settings, pitch: parseFloat(e.target.value)})}
                        className="w-full accent-cyan-500"
                      />
                    </div>
                    <div className="flex-1">
                      <label className="block text-[10px] uppercase text-cyan-500/70 mb-1">Rate: {settings.rate}</label>
                      <input 
                        type="range" min="0.5" max="1.5" step="0.05"
                        value={settings.rate}
                        onChange={(e) => setSettings({...settings, rate: parseFloat(e.target.value)})}
                        className="w-full accent-cyan-500"
                      />
                    </div>
                  </div>
                  <div className="flex items-center space-x-3 bg-slate-800/50 p-4 rounded border border-cyan-900/30">
                    <input 
                      type="checkbox"
                      id="useTTS"
                      checked={settings.useBrowserTTS}
                      onChange={(e) => setSettings({...settings, useBrowserTTS: e.target.checked})}
                      className="w-4 h-4 accent-cyan-500 rounded"
                    />
                    <label htmlFor="useTTS" className="text-xs uppercase tracking-widest text-cyan-200 cursor-pointer">Override with Browser Speech API</label>
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase text-cyan-500/70 mb-1">Neural Persona Prompt</label>
                    <textarea 
                      value={settings.customPrompt}
                      onChange={(e) => setSettings({...settings, customPrompt: e.target.value})}
                      className="w-full h-32 bg-slate-800 border border-cyan-900/50 rounded px-3 py-2 text-xs font-mono text-cyan-100 focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                </div>
                <button onClick={() => { closeAdmin(); if (status === ConnectionStatus.CONNECTED) { stopSession(); startSession(); } }} className="w-full py-4 bg-cyan-600 text-slate-950 font-bold uppercase tracking-widest rounded hover:bg-cyan-400 shadow-lg transition-all">Apply & Sync Core</button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Interface Area */}
      <main className="flex-1 w-full max-w-5xl flex flex-col md:flex-row gap-6 my-6 overflow-hidden z-20">
        <div className="flex-1 flex flex-col items-center justify-center space-y-8 relative">
          <div className="absolute inset-0 bg-cyan-500/5 rounded-full blur-[120px] pointer-events-none" />
          <Visualizer isSpeaking={isSpeaking} isListening={status === ConnectionStatus.CONNECTED} />
          <div className="text-center px-4 max-w-md">
            {status === ConnectionStatus.IDLE && <p className="text-sm opacity-60 animate-pulse tracking-[0.2em] uppercase">System Ready: Initialize Neural Link</p>}
            {status === ConnectionStatus.CONNECTED && <p className="text-sm tracking-[0.3em] font-bold text-cyan-300 uppercase">Secure Link Active</p>}
            {error && (
              <div className="mt-4 p-3 bg-red-950/30 border border-red-500/30 rounded text-red-400 text-xs font-mono uppercase leading-relaxed">
                <span className="font-bold">[ ERROR ]</span><br/>
                {error}
              </div>
            )}
          </div>
        </div>

        {/* Terminal Logs */}
        <div className="w-full md:w-96 flex flex-col neon-border bg-slate-900/60 backdrop-blur-md p-4 rounded-lg">
          <div className="flex items-center justify-between mb-2 text-[10px] opacity-40 uppercase font-bold tracking-widest">
            <span>Neural Stream</span>
            <span>Real-time</span>
          </div>
          <div ref={scrollRef} className="flex-1 overflow-y-auto space-y-4 pr-2 custom-scrollbar text-sm">
            {transcriptions.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-cyan-900/40 italic text-center space-y-3 p-4">
                <div className="text-3xl animate-pulse">⚡</div>
                <p className="text-xs uppercase tracking-widest leading-loose">Establishing uplink...<br/>Waiting for neural authorization.</p>
              </div>
            ) : (
              transcriptions.map((t, i) => (
                <div key={i} className={`flex flex-col ${t.role === 'user' ? 'items-end' : 'items-start'} animate-in slide-in-from-bottom-2 duration-300`}>
                  <span className={`text-[9px] uppercase font-bold mb-1 tracking-tighter ${t.role === 'user' ? 'text-green-500' : 'text-cyan-500'}`}>
                    {t.role === 'user' ? '[USER]' : '[JURUS X]'}
                  </span>
                  <div className={`p-3 rounded-md max-w-[90%] border shadow-sm ${
                    t.role === 'user' 
                    ? 'bg-green-500/10 border-green-500/30 text-green-100 rounded-tr-none' 
                    : 'bg-cyan-500/10 border-cyan-500/30 text-cyan-100 rounded-tl-none'
                  }`}>
                    {t.text}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </main>

      {/* Footer Controls */}
      <footer className="w-full max-w-xl flex flex-col items-center space-y-6 z-30 mb-4">
        <button
          onClick={toggleConnection}
          disabled={status === ConnectionStatus.CONNECTING}
          className={`group relative px-14 py-5 rounded-full font-bold uppercase tracking-[0.5em] transition-all duration-300 text-sm ${
            status === ConnectionStatus.CONNECTED
            ? 'bg-red-500/20 text-red-500 border border-red-500/50 hover:bg-red-600 hover:text-white'
            : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400 hover:scale-105 shadow-[0_0_40px_rgba(34,211,238,0.5)]'
          } ${status === ConnectionStatus.CONNECTING ? 'opacity-50 cursor-wait' : ''}`}
        >
          {status === ConnectionStatus.CONNECTED ? 'Shutdown' : status === ConnectionStatus.CONNECTING ? 'Calibrating...' : 'Initialize Jurus X'}
          
          <span className="absolute -top-1 -left-1 w-2 h-2 border-t border-l border-current opacity-0 group-hover:opacity-100 transition-opacity" />
          <span className="absolute -bottom-1 -right-1 w-2 h-2 border-b border-r border-current opacity-0 group-hover:opacity-100 transition-opacity" />
        </button>

        <div className="flex space-x-12 opacity-30 text-[9px] uppercase tracking-[0.2em] font-bold">
          <div className="flex flex-col items-center">
            <span>Dev Core</span>
            <span className="text-cyan-500">Mohsin Ali</span>
          </div>
          <div className="flex flex-col items-center">
            <span>Design</span>
            <span className="text-purple-500">Emotion</span>
          </div>
          <div className="flex flex-col items-center">
            <span>Security</span>
            <span className="text-green-500">Encrypted</span>
          </div>
        </div>
      </footer>

      {/* Grid Overlay */}
      <div className="fixed inset-0 pointer-events-none opacity-[0.03] z-0" 
        style={{ backgroundImage: `linear-gradient(#22d3ee 1px, transparent 1px), linear-gradient(90deg, #22d3ee 1px, transparent 1px)`, backgroundSize: '40px 40px' }} 
      />
    </div>
  );
};

export default App;
