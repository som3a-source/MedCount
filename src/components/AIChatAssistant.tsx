import { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Send,
  Paperclip,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Copy,
  Check,
  Trash2,
  X,
  FileText,
  Image as ImageIcon,
  Square,
  Loader2,
  Maximize2,
  Minimize2,
  FileSpreadsheet,
  GripHorizontal,
  PhoneCall,
  PhoneOff,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { apiPost, getAuthToken } from '../lib/api.ts';

interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeLabel: string;
  dataBase64?: string;
  textContent?: string;
  previewUrl?: string;
  kind: 'image' | 'pdf' | 'spreadsheet' | 'text';
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  attachmentNames?: string[];
  error?: boolean;
}

const STORAGE_MESSAGES_KEY = 'almohader_ai_chat_messages_v2';
const STORAGE_LAUNCHER_POS_KEY = 'almohader_ai_launcher_pos_v1';
const MAX_FILE_BYTES = 8 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function loadSavedMessages(): ChatMessage[] {
  try {
    localStorage.removeItem(STORAGE_MESSAGES_KEY);
  } catch {
    // ignore storage errors
  }
  return [];
}

const STORAGE_PREFS_KEY = 'almohader_ai_chat_prefs_v3';

type ChatVoiceGender = 'female' | 'male';
type ChatVoiceAccent = 'egyptian' | 'arabic' | 'auto';

interface ChatPrefs {
  autoSpeak: boolean;
  gender: ChatVoiceGender;
  accent: ChatVoiceAccent;
}

function detectMessageLang(text: string, accent: ChatVoiceAccent = 'egyptian'): 'en-US' | 'ar-EG' | 'ar-SA' {
  const s = String(text || '');
  const ar = (s.match(/[\u0600-\u06FF]/g) || []).length;
  const lat = (s.match(/[A-Za-z]/g) || []).length;
  if (lat > ar * 1.3 && lat >= 4) return 'en-US';
  if (accent === 'arabic') return 'ar-SA';
  return 'ar-EG';
}

function detectVoicePrefChange(text: string): Partial<ChatPrefs> | null {
  const s = String(text || '').toLowerCase();
  const patch: Partial<ChatPrefs> = {};
  if (/(صوت\s*(راجل|رجل|ذكر|شاب|ولد)|تتكلم\s*بصوت\s*(راجل|رجل)|male\s*voice|man\s*voice)/.test(s)) {
    patch.gender = 'male';
  } else if (/(صوت\s*(انث|أنث|بنت|ست|امرأ|امرا|سيده|سيدة|حريم)|تتكلمي\s*بصوت\s*(بنت|ست|انث|أنث)|female\s*voice|woman\s*voice)/.test(s)) {
    patch.gender = 'female';
  }
  if (/(فصحى|عربي\s*فصيح|العربية\s*الفصحى|standard\s*arabic|formal\s*arabic)/.test(s)) {
    patch.accent = 'arabic';
  } else if (/(مصري|عامي[ةه]\s*مصري|اللهج[ةه]\s*المصري|بالمصري|egyptian)/.test(s)) {
    patch.accent = 'egyptian';
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

function pickPreferredBrowserVoice(
  voices: SpeechSynthesisVoice[],
  targetLang: 'en-US' | 'ar-EG' | 'ar-SA',
  gender: ChatVoiceGender
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  const prefix = targetLang.slice(0, 2).toLowerCase();
  const langMatches = voices.filter((v) => v.lang.toLowerCase().startsWith(prefix));
  const pool = langMatches.length > 0 ? langMatches : voices;
  const exactPool = pool.filter((v) => v.lang.toLowerCase().startsWith(targetLang.toLowerCase()));
  const femaleRe = /(salma|hoda|laila|fatima|zariyah|amira|noura|amina|sana|reem|zira|samantha|aria|jenny|karen|susan|female|woman|kore|aoede)/i;
  const maleRe = /(shakir|maged|tarik|hamdan|omar|bassel|hamed|naayf|david|mark|george|male|man|charon|fenrir|puck)/i;

  const findByGender = (list: SpeechSynthesisVoice[]) => {
    if (gender === 'female') {
      return list.find((v) => femaleRe.test(v.name)) || list.find((v) => !maleRe.test(v.name)) || null;
    }
    return list.find((v) => maleRe.test(v.name)) || list.find((v) => !femaleRe.test(v.name)) || null;
  };

  return findByGender(exactPool) || findByGender(pool) || exactPool[0] || pool[0] || null;
}

function loadSavedPrefs(): ChatPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_PREFS_KEY);
    if (!raw) return { autoSpeak: false, gender: 'female', accent: 'egyptian' };
    const p = JSON.parse(raw);
    return {
      autoSpeak: Boolean(p?.autoSpeak),
      gender: p?.gender === 'male' ? 'male' : 'female',
      accent: p?.accent === 'arabic' ? 'arabic' : p?.accent === 'auto' ? 'auto' : 'egyptian',
    };
  } catch {
    return { autoSpeak: false, gender: 'female', accent: 'egyptian' };
  }
}

function CodeBlockCard({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="my-2 rounded-xl overflow-hidden border border-slate-700 bg-slate-900 text-slate-100" dir="ltr">
      <div className="flex items-center justify-between px-3 py-1.5 bg-slate-800 text-[10px] font-mono text-slate-300">
        <span>{lang || 'code'}</span>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(code).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          }}
          className="inline-flex items-center gap-1 text-slate-200 hover:text-white cursor-pointer"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'تم' : 'نسخ'}</span>
        </button>
      </div>
      <pre className="p-3 text-xs font-mono overflow-x-auto leading-relaxed whitespace-pre-wrap break-words">
        {code}
      </pre>
    </div>
  );
}

function renderInlineFormatting(line: string, keyPrefix: string) {
  const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    const k = `${keyPrefix}-${idx}`;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={k} className="font-bold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={k}
          dir="ltr"
          className="inline-block px-1.5 py-0.5 mx-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[11px] text-[#2E3A87]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={k}>{part}</span>;
  });
}

function SafeMessageBody({ text }: { text: string }) {
  const segments = text.split(/(```[\s\S]*?```)/g);
  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed break-words">
      {segments.map((seg, sIdx) => {
        if (seg.startsWith('```') && seg.endsWith('```')) {
          const inner = seg.slice(3, -3);
          const firstNl = inner.indexOf('\n');
          const lang = firstNl > -1 ? inner.slice(0, firstNl).trim() : '';
          const code = (firstNl > -1 ? inner.slice(firstNl + 1) : inner).trim();
          return <CodeBlockCard key={sIdx} code={code} lang={lang} />;
        }
        const lines = seg.split('\n');
        return (
          <div key={sIdx} className="space-y-1">
            {lines.map((rawLine, lIdx) => {
              const line = rawLine.trimEnd();
              if (!line.trim()) return <div key={lIdx} className="h-1" />;
              const heading = line.match(/^(#{1,3})\s+(.+)$/);
              if (heading) {
                return (
                  <div key={lIdx} className="font-bold text-slate-900 pt-1">
                    {renderInlineFormatting(heading[2], `${sIdx}-${lIdx}`)}
                  </div>
                );
              }
              const bullet = line.match(/^\s*[-*•]\s+(.+)$/);
              if (bullet) {
                return (
                  <div key={lIdx} className="flex items-start gap-2 pr-1">
                    <span className="text-[#2E3A87] font-bold mt-0.5">•</span>
                    <span className="min-w-0 flex-1">
                      {renderInlineFormatting(bullet[1], `${sIdx}-${lIdx}`)}
                    </span>
                  </div>
                );
              }
              const numbered = line.match(/^\s*(\d+[.)])\s+(.+)$/);
              if (numbered) {
                return (
                  <div key={lIdx} className="flex items-start gap-2 pr-1">
                    <span className="text-[#2E3A87] font-mono font-bold text-xs mt-0.5 shrink-0">
                      {numbered[1]}
                    </span>
                    <span className="min-w-0 flex-1">
                      {renderInlineFormatting(numbered[2], `${sIdx}-${lIdx}`)}
                    </span>
                  </div>
                );
              }
              return <p key={lIdx}>{renderInlineFormatting(line, `${sIdx}-${lIdx}`)}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
}

interface AIChatPanelProps {
  compact?: boolean;
  onClose?: () => void;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onHeaderPointerDown?: (e: React.PointerEvent<HTMLDivElement>) => void;
  systemContext?: string;
  sessionKey?: string | number | null;
}

export function AIChatPanel({
  compact = false,
  onClose,
  expanded = false,
  onToggleExpand,
  onHeaderPointerDown,
  systemContext,
  sessionKey,
}: AIChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>(loadSavedMessages);
  const [prefs, setPrefs] = useState(loadSavedPrefs);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState('');

  // Live Voice Call mode state
  const [callActive, setCallActive] = useState(false);
  const [callStatus, setCallStatus] = useState<'listening' | 'thinking' | 'speaking' | 'muted'>('speaking');
  const [callMuted, setCallMuted] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);
  const [callTranscript, setCallTranscript] = useState('');
  const [callReplyText, setCallReplyText] = useState('');
  const [callUsingFallbackMic, setCallUsingFallbackMic] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ttsBlobCacheRef = useRef<Map<string, string>>(new Map());
  const ttsAbortRef = useRef<AbortController | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaChunksRef = useRef<Blob[]>([]);
  const streamAbortRef = useRef<AbortController | null>(null);
  const prefsRef = useRef(prefs);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const speechRecRef = useRef<any>(null);

  const messagesRef = useRef<ChatMessage[]>(messages);
  const callActiveRef = useRef(false);
  const callMutedRef = useRef(false);
  const callAbortRef = useRef<AbortController | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const callRecRef = useRef<any>(null);
  const callMediaRef = useRef<MediaRecorder | null>(null);
  const callMediaStreamRef = useRef<MediaStream | null>(null);
  const callTimerRef = useRef<number | null>(null);
  const callRestartTimerRef = useRef<number | null>(null);
  const callMediaChunksRef = useRef<Blob[]>([]);
  const callFallbackCancelRef = useRef(false);
  const callSpeakDoneRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    prefsRef.current = prefs;
    try {
      localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // ignore storage quota
    }
  }, [prefs]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending]);

  // Reset all in-memory chat history whenever session/user changes
  useEffect(() => {
    clearConversation();
    setInput('');
  }, [sessionKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    return () => {
      endVoiceCall();
      if (streamAbortRef.current) {
        streamAbortRef.current.abort();
        streamAbortRef.current = null;
      }
      stopSpeaking();
      ttsBlobCacheRef.current.forEach((url) => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      });
      ttsBlobCacheRef.current.clear();
      if (audioRef.current) {
        try {
          audioRef.current.pause();
          audioRef.current.src = '';
        } catch {
          // ignore
        }
        audioRef.current = null;
      }
      if (speechRecRef.current) {
        try {
          speechRecRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function formatCallDuration(totalSec: number): string {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function stopCallListeners() {
    if (callRestartTimerRef.current) {
      window.clearTimeout(callRestartTimerRef.current);
      callRestartTimerRef.current = null;
    }
    if (callRecRef.current) {
      try {
        callRecRef.current.onend = null;
        callRecRef.current.onerror = null;
        callRecRef.current.onresult = null;
        callRecRef.current.abort?.();
        callRecRef.current.stop?.();
      } catch {
        // ignore
      }
      callRecRef.current = null;
    }
    if (callMediaRef.current && callMediaRef.current.state !== 'inactive') {
      try {
        callMediaRef.current.stop();
      } catch {
        // ignore
      }
    }
    callMediaRef.current = null;
    if (callMediaStreamRef.current) {
      callMediaStreamRef.current.getTracks().forEach((t) => t.stop());
      callMediaStreamRef.current = null;
    }
    setCallUsingFallbackMic(false);
  }

  function getPersistentAudio(): HTMLAudioElement {
    if (!audioRef.current) {
      const el = new Audio();
      el.preload = 'auto';
      audioRef.current = el;
    }
    return audioRef.current;
  }

  function base64ToObjectUrl(base64: string, mimeType: string, cacheKey: string): string {
    const existing = ttsBlobCacheRef.current.get(cacheKey);
    if (existing) return existing;
    const binStr = atob(base64);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
    const url = URL.createObjectURL(blob);
    const cache = ttsBlobCacheRef.current;
    if (cache.size >= 12) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey) {
        const oldUrl = cache.get(oldestKey);
        if (oldUrl) {
          try {
            URL.revokeObjectURL(oldUrl);
          } catch {
            // ignore
          }
        }
        cache.delete(oldestKey);
      }
    }
    cache.set(cacheKey, url);
    return url;
  }

  function stopSpeaking() {
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (audioRef.current) {
      try {
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } catch {
        // ignore
      }
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingId(null);
    if (callSpeakDoneRef.current) {
      const done = callSpeakDoneRef.current;
      callSpeakDoneRef.current = null;
      done();
    }
  }

  function speakForCall(text: string): Promise<void> {
    stopSpeaking();
    return new Promise((resolve) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        if (callSpeakDoneRef.current === done) callSpeakDoneRef.current = null;
        resolve();
      };
      callSpeakDoneRef.current = done;

      const browserSpeak = () => {
        if (!callActiveRef.current || typeof window === 'undefined' || !('speechSynthesis' in window)) {
          done();
          return;
        }
        const curPrefs = prefsRef.current;
        const targetLang = detectMessageLang(text, curPrefs.accent);
        const clean = text.replace(/```[\s\S]*?```/g, '').replace(/[*`#]/g, '').trim().slice(0, 700);
        if (!clean) {
          done();
          return;
        }
        const runUtter = () => {
          if (!callActiveRef.current) {
            done();
            return;
          }
          const utter = new SpeechSynthesisUtterance(clean);
          utter.lang = targetLang;
          utter.voice = pickPreferredBrowserVoice(window.speechSynthesis.getVoices(), targetLang, curPrefs.gender);
          utter.rate = 1.04;
          utter.pitch = curPrefs.gender === 'female' ? 1.08 : 0.96;
          utter.onend = done;
          utter.onerror = done;
          window.speechSynthesis.cancel();
          window.speechSynthesis.resume?.();
          window.speechSynthesis.speak(utter);
        };
        if (window.speechSynthesis.getVoices().length > 0) {
          runUtter();
        } else {
          let fired = false;
          const onVoices = () => {
            if (fired) return;
            fired = true;
            window.speechSynthesis.removeEventListener('voiceschanged', onVoices);
            runUtter();
          };
          window.speechSynthesis.addEventListener('voiceschanged', onVoices);
          window.setTimeout(onVoices, 240);
        }
      };

      const curPrefs = prefsRef.current;
      const detectedLang = detectMessageLang(text, curPrefs.accent);
      const cacheKey = `${curPrefs.gender}:${curPrefs.accent}:${detectedLang}:${text.trim().slice(0, 260)}`;
      const cachedUrl = ttsBlobCacheRef.current.get(cacheKey);
      const playUrl = (url: string) => {
        const audio = getPersistentAudio();
        audio.onended = () => done();
        audio.onerror = () => browserSpeak();
        audio.src = url;
        audio.currentTime = 0;
        audio.play().catch(() => browserSpeak());
      };

      if (cachedUrl) {
        playUrl(cachedUrl);
        return;
      }

      const ctrl = new AbortController();
      ttsAbortRef.current = ctrl;
      const timer = window.setTimeout(() => ctrl.abort(), 4500);
      const token = getAuthToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'MedCount',
      };
      if (token) headers.Authorization = `Bearer ${token}`;

      fetch('/api/ai/tts', {
        method: 'POST',
        headers,
        credentials: 'include',
        signal: ctrl.signal,
        body: JSON.stringify({
          text,
          gender: curPrefs.gender,
          accent: curPrefs.accent,
          lang: detectedLang,
        }),
      })
        .then(async (resp) => {
          window.clearTimeout(timer);
          if (!resp.ok) throw new Error('tts_failed');
          const res = (await resp.json()) as { audioBase64?: string; mimeType?: string };
          if (!res?.audioBase64 || !callActiveRef.current) throw new Error('no_audio');
          const url = base64ToObjectUrl(res.audioBase64, res.mimeType || 'audio/wav', cacheKey);
          playUrl(url);
        })
        .catch(() => {
          window.clearTimeout(timer);
          if (!callActiveRef.current) {
            done();
            return;
          }
          browserSpeak();
        })
        .finally(() => {
          if (ttsAbortRef.current === ctrl) ttsAbortRef.current = null;
        });
    });
  }

  function scheduleCallListen(delayMs = 100) {
    if (!callActiveRef.current) return;
    if (callMutedRef.current) {
      setCallStatus('muted');
      return;
    }
    if (callRestartTimerRef.current) {
      window.clearTimeout(callRestartTimerRef.current);
    }
    callRestartTimerRef.current = window.setTimeout(() => {
      callRestartTimerRef.current = null;
      if (callActiveRef.current && !callMutedRef.current) {
        void listenInCall();
      }
    }, delayMs);
  }

  async function processCallUtterance(spokenText: string) {
    const clean = spokenText.trim();
    if (!clean || !callActiveRef.current) {
      scheduleCallListen(300);
      return;
    }
    stopCallListeners();
    setCallTranscript(clean);
    setCallReplyText('');
    setCallStatus('thinking');

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: clean,
      createdAt: new Date().toISOString(),
    };
    const replyMsgId = `a-${Date.now() + 1}`;
    const placeholderMsg: ChatMessage = {
      id: replyMsgId,
      role: 'assistant',
      text: '',
      createdAt: new Date().toISOString(),
    };
    const historyForApi = [...messagesRef.current, userMsg].slice(-4).map((m) => ({
      role: m.role,
      text: m.text,
    }));
    setMessages((prev) => [...prev, userMsg, placeholderMsg]);

    const prefPatch = detectVoicePrefChange(clean);
    let activePrefs = prefsRef.current;
    if (prefPatch) {
      activePrefs = { ...activePrefs, ...prefPatch };
      prefsRef.current = activePrefs;
      setPrefs(activePrefs);
    }

    let accumulated = '';
    try {
      const token = getAuthToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'MedCount',
      };
      if (token) headers.Authorization = `Bearer ${token}`;

      const ctrl = new AbortController();
      if (callAbortRef.current) callAbortRef.current.abort();
      callAbortRef.current = ctrl;

      const resp = await fetch('/api/ai/chat/stream', {
        method: 'POST',
        headers,
        credentials: 'include',
        signal: ctrl.signal,
        body: JSON.stringify({
          messages: historyForApi,
          attachments: [],
          gender: activePrefs.gender,
          accent: activePrefs.accent,
          systemContext,
          voiceMode: true,
        }),
      });
      if (!resp.ok || !resp.body) throw new Error('chat_failed');

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';
        for (const rawEv of events) {
          const lines = rawEv.split('\n');
          let evName = 'message';
          let dataLine = '';
          for (const ln of lines) {
            if (ln.startsWith('event:')) evName = ln.slice(6).trim();
            if (ln.startsWith('data:')) dataLine += ln.slice(5).trim();
          }
          if (!dataLine) continue;
          try {
            const payload = JSON.parse(dataLine) as { text?: string; reply?: string };
            if (evName === 'delta' && payload.text) {
              accumulated += payload.text;
              setCallReplyText(accumulated);
              setMessages((prev) =>
                prev.map((m) => (m.id === replyMsgId ? { ...m, text: accumulated } : m))
              );
            } else if (evName === 'done' && payload.reply) {
              accumulated = payload.reply;
              setCallReplyText(accumulated);
              setMessages((prev) =>
                prev.map((m) => (m.id === replyMsgId ? { ...m, text: accumulated } : m))
              );
            }
          } catch {
            // ignore chunk parse error
          }
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError' || !callActiveRef.current) return;
      accumulated = 'عذراً، حصل مشكلة مؤقتة. ممكن تقولها تاني؟';
      setCallReplyText(accumulated);
      setMessages((prev) =>
        prev.map((m) => (m.id === replyMsgId ? { ...m, text: accumulated, error: true } : m))
      );
    } finally {
      callAbortRef.current = null;
    }

    if (!callActiveRef.current) return;
    if (accumulated.trim()) {
      setCallStatus('speaking');
      await speakForCall(accumulated.trim());
    }
    scheduleCallListen(100);
  }

  async function listenInCall() {
    if (!callActiveRef.current || callMutedRef.current) return;
    stopCallListeners();
    setCallTranscript('');
    setCallStatus('listening');

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = window as any;
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.lang = navigator.language?.startsWith('en') ? 'en-US' : 'ar-EG';
        rec.continuous = false;
        rec.interimResults = true;
        let captured = '';
        let hadFatalErr = false;

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        rec.onresult = (event: any) => {
          let str = '';
          for (let i = 0; i < event.results.length; i++) {
            str += event.results[i][0].transcript + ' ';
          }
          captured = str.trim();
          setCallTranscript(captured);
        };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        rec.onerror = (event: any) => {
          const code = String(event?.error || '');
          if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'audio-capture') {
            hadFatalErr = true;
            setVoiceNotice('اسمح بصلاحية الميكروفون');
            endVoiceCall();
          }
        };
        rec.onend = () => {
          callRecRef.current = null;
          if (!callActiveRef.current || hadFatalErr) return;
          if (callMutedRef.current) {
            setCallStatus('muted');
            return;
          }
          if (captured.trim()) {
            void processCallUtterance(captured.trim());
          } else {
            scheduleCallListen(220);
          }
        };
        callRecRef.current = rec;
        rec.start();
        return;
      } catch {
        // fallback below
      }
    }

    // Fallback: MediaRecorder + /api/ai/transcribe
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceNotice('الميكروفون غير مدعوم');
      endVoiceCall();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!callActiveRef.current || callMutedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      callMediaStreamRef.current = stream;
      callFallbackCancelRef.current = false;
      const mr = new MediaRecorder(stream);
      callMediaChunksRef.current = [];
      setCallUsingFallbackMic(true);

      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) callMediaChunksRef.current.push(ev.data);
      };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (callMediaStreamRef.current === stream) callMediaStreamRef.current = null;
        callMediaRef.current = null;
        setCallUsingFallbackMic(false);
        if (!callActiveRef.current || callFallbackCancelRef.current || callMutedRef.current) return;

        const blob = new Blob(callMediaChunksRef.current, { type: mr.mimeType || 'audio/webm' });
        if (blob.size < 400) {
          scheduleCallListen(400);
          return;
        }
        setCallStatus('thinking');
        try {
          const dataUrl = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.readAsDataURL(blob);
          });
          const res = await apiPost<{ text: string }>('/api/ai/transcribe', {
            dataBase64: dataUrl,
            mimeType: blob.type || 'audio/webm',
            accent: 'auto',
          });
          if (res.text?.trim()) {
            void processCallUtterance(res.text.trim());
          } else {
            scheduleCallListen(350);
          }
        } catch {
          scheduleCallListen(500);
        }
      };
      callMediaRef.current = mr;
      mr.start();
    } catch {
      setVoiceNotice('اسمح بصلاحية الميكروفون');
      endVoiceCall();
    }
  }

  function finishFallbackUtterance() {
    if (callMediaRef.current && callMediaRef.current.state !== 'inactive') {
      callFallbackCancelRef.current = false;
      callMediaRef.current.stop();
    }
  }

  async function startVoiceCall() {
    if (callActiveRef.current) return;
    stopSpeaking();
    if (recording) {
      if (speechRecRef.current) {
        try {
          speechRecRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      setRecording(false);
    }

    callActiveRef.current = true;
    callMutedRef.current = false;
    setCallMuted(false);
    setCallSeconds(0);
    setCallTranscript('');
    setCallActive(true);
    setCallStatus('speaking');
    setVoiceNotice('');

    if (callTimerRef.current) window.clearInterval(callTimerRef.current);
    callTimerRef.current = window.setInterval(() => {
      setCallSeconds((s) => s + 1);
    }, 1000);

    const greeting =
      prefsRef.current.gender === 'male'
        ? 'أهلاً بيك، أنا مساعدك الشخصي، أقدر أساعدك إزاي؟'
        : 'أهلاً بيك، أنا مساعدتك الشخصية، أقدر أساعدك إزاي؟';
    setCallReplyText(greeting);
    setMessages((prev) => [
      ...prev,
      {
        id: `a-greet-${Date.now()}`,
        role: 'assistant',
        text: greeting,
        createdAt: new Date().toISOString(),
      },
    ]);

    await speakForCall(greeting);
    if (callActiveRef.current) {
      scheduleCallListen(120);
    }
  }

  function toggleCallMute() {
    const nextMuted = !callMutedRef.current;
    callMutedRef.current = nextMuted;
    setCallMuted(nextMuted);
    if (nextMuted) {
      callFallbackCancelRef.current = true;
      stopCallListeners();
      setCallStatus('muted');
    } else if (callActiveRef.current) {
      scheduleCallListen(150);
    }
  }

  function endVoiceCall() {
    callActiveRef.current = false;
    callMutedRef.current = false;
    callFallbackCancelRef.current = true;
    if (callTimerRef.current) {
      window.clearInterval(callTimerRef.current);
      callTimerRef.current = null;
    }
    if (callAbortRef.current) {
      callAbortRef.current.abort();
      callAbortRef.current = null;
    }
    stopCallListeners();
    stopSpeaking();
    setCallActive(false);
    setCallMuted(false);
    setCallSeconds(0);
    setCallTranscript('');
    setCallReplyText('');
  }

  function speakWithBrowserFallback(text: string, msgId: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setSpeakingId(null);
      return;
    }
    const curPrefs = prefsRef.current;
    const targetLang = detectMessageLang(text, curPrefs.accent);
    const clean = text
      .replace(/```[\s\S]*?```/g, targetLang.startsWith('en') ? ' Code is shown on screen. ' : ' تم عرض الكود على الشاشة. ')
      .replace(/[*`#]/g, '')
      .slice(0, 1200);

    const runSpeak = () => {
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = targetLang;
      utter.voice = pickPreferredBrowserVoice(window.speechSynthesis.getVoices(), targetLang, curPrefs.gender);
      utter.rate = 1.04;
      utter.pitch = curPrefs.gender === 'female' ? 1.08 : 0.96;
      utter.onend = () => setSpeakingId(null);
      utter.onerror = () => setSpeakingId(null);
      setSpeakingId(msgId);
      window.speechSynthesis.cancel();
      window.speechSynthesis.resume?.();
      window.speechSynthesis.speak(utter);
    };

    const existingVoices = window.speechSynthesis.getVoices();
    if (existingVoices.length > 0) {
      runSpeak();
    } else {
      let fired = false;
      const handleVoices = () => {
        if (fired) return;
        fired = true;
        window.speechSynthesis.removeEventListener('voiceschanged', handleVoices);
        runSpeak();
      };
      window.speechSynthesis.addEventListener('voiceschanged', handleVoices);
      window.setTimeout(handleVoices, 280);
    }
  }

  async function handleSpeak(msg: ChatMessage) {
    if (speakingId === msg.id) {
      stopSpeaking();
      return;
    }
    stopSpeaking();
    setSpeakingId(msg.id);

    const curPrefs = prefsRef.current;
    const detectedLang = detectMessageLang(msg.text, curPrefs.accent);
    const cacheKey = `${curPrefs.gender}:${curPrefs.accent}:${detectedLang}:${msg.text.trim().slice(0, 260)}`;
    const playUrl = async (url: string) => {
      const audio = getPersistentAudio();
      audio.onended = () => setSpeakingId(null);
      audio.onerror = () => speakWithBrowserFallback(msg.text, msg.id);
      audio.src = url;
      audio.currentTime = 0;
      await audio.play();
    };

    const cachedUrl = ttsBlobCacheRef.current.get(cacheKey);
    if (cachedUrl) {
      try {
        await playUrl(cachedUrl);
        return;
      } catch {
        speakWithBrowserFallback(msg.text, msg.id);
        return;
      }
    }

    const ctrl = new AbortController();
    ttsAbortRef.current = ctrl;
    const timer = setTimeout(() => ctrl.abort(), 4500);
    try {
      const token = getAuthToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'MedCount',
      };
      if (token) headers.Authorization = `Bearer ${token}`;

      const resp = await fetch('/api/ai/tts', {
        method: 'POST',
        headers,
        credentials: 'include',
        signal: ctrl.signal,
        body: JSON.stringify({
          text: msg.text,
          gender: curPrefs.gender,
          accent: curPrefs.accent,
          lang: detectedLang,
        }),
      });
      clearTimeout(timer);
      if (!resp.ok) throw new Error('tts_failed');
      const res = (await resp.json()) as { audioBase64?: string; mimeType?: string };
      if (!res?.audioBase64) throw new Error('no_audio');
      const url = base64ToObjectUrl(res.audioBase64, res.mimeType || 'audio/wav', cacheKey);
      await playUrl(url);
    } catch {
      clearTimeout(timer);
      speakWithBrowserFallback(msg.text, msg.id);
    } finally {
      if (ttsAbortRef.current === ctrl) ttsAbortRef.current = null;
    }
  }

  async function handleFilesSelected(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setVoiceNotice('');
    const next: ChatAttachment[] = [];
    for (const file of Array.from(fileList).slice(0, 4 - attachments.length)) {
      if (file.size > MAX_FILE_BYTES) {
        setVoiceNotice(`الحد الأقصى 8MB`);
        continue;
      }
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      const mime = (file.type || '').toLowerCase();

      if (mime.startsWith('image/')) {
        const dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.readAsDataURL(file);
        });
        next.push({
          id: `${Date.now()}-${Math.random()}`,
          name: file.name,
          mimeType: mime,
          sizeLabel: formatBytes(file.size),
          dataBase64: dataUrl,
          previewUrl: dataUrl,
          kind: 'image',
        });
      } else if (mime === 'application/pdf' || ext === 'pdf') {
        const dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.readAsDataURL(file);
        });
        next.push({
          id: `${Date.now()}-${Math.random()}`,
          name: file.name,
          mimeType: 'application/pdf',
          sizeLabel: formatBytes(file.size),
          dataBase64: dataUrl,
          kind: 'pdf',
        });
      } else if (['xlsx', 'xls', 'csv'].includes(ext)) {
        try {
          const buf = await file.arrayBuffer();
          const wb = XLSX.read(buf, { type: 'array' });
          const firstSheet = wb.SheetNames[0];
          const csv = firstSheet ? XLSX.utils.sheet_to_csv(wb.Sheets[firstSheet]) : '';
          next.push({
            id: `${Date.now()}-${Math.random()}`,
            name: file.name,
            mimeType: 'text/csv',
            sizeLabel: formatBytes(file.size),
            textContent: csv.slice(0, 22000),
            kind: 'spreadsheet',
          });
        } catch {
          setVoiceNotice(`تعذر قراءة الملف`);
        }
      } else if (['txt', 'json', 'md', 'log', 'xml'].includes(ext) || mime.startsWith('text/')) {
        const text = await file.text();
        next.push({
          id: `${Date.now()}-${Math.random()}`,
          name: file.name,
          mimeType: 'text/plain',
          sizeLabel: formatBytes(file.size),
          textContent: text.slice(0, 22000),
          kind: 'text',
        });
      }
    }
    if (next.length > 0) setAttachments((prev) => [...prev, ...next].slice(0, 4));
  }

  async function toggleVoiceRecording() {
    if (recording) {
      if (speechRecRef.current) {
        try {
          speechRecRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      setRecording(false);
      return;
    }

    setVoiceNotice('');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = window as any;
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        const hintFromInput = input.trim();
        rec.lang = hintFromInput ? detectMessageLang(hintFromInput) : navigator.language?.startsWith('en') ? 'en-US' : 'ar-EG';
        rec.continuous = false;
        rec.interimResults = true;
        const baseText = input;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        rec.onresult = (event: any) => {
          let str = '';
          for (let i = 0; i < event.results.length; i++) {
            str += event.results[i][0].transcript + ' ';
          }
          setInput(`${baseText ? baseText.trim() + ' ' : ''}${str.trim()}`);
        };
        rec.onerror = () => {
          setRecording(false);
          setVoiceNotice('اسمح بصلاحية الميكروفون');
        };
        rec.onend = () => {
          setRecording(false);
          speechRecRef.current = null;
        };
        speechRecRef.current = rec;
        rec.start();
        setRecording(true);
        return;
      } catch {
        // fallback below
      }
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceNotice('الميكروفون غير مدعوم');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      mediaChunksRef.current = [];
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) mediaChunksRef.current.push(ev.data);
      };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(mediaChunksRef.current, { type: mr.mimeType || 'audio/webm' });
        if (blob.size === 0) return;
        setTranscribing(true);
        try {
          const dataUrl = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.readAsDataURL(blob);
          });
          const res = await apiPost<{ text: string }>('/api/ai/transcribe', {
            dataBase64: dataUrl,
            mimeType: blob.type || 'audio/webm',
            accent: prefsRef.current.accent,
          });
          if (res.text) {
            setInput((prev) => `${prev ? prev.trim() + ' ' : ''}${res.text.trim()}`);
          }
        } catch (err) {
          setVoiceNotice(err instanceof Error ? err.message : 'تعذر تحويل الصوت');
        } finally {
          setTranscribing(false);
        }
      };
      mediaRecorderRef.current = mr;
      mr.start();
      setRecording(true);
    } catch {
      setVoiceNotice('اسمح بصلاحية الميكروفون');
    }
  }

  async function sendMessage(overrideText?: string) {
    const text = (overrideText !== undefined ? overrideText : input).trim();
    if ((!text && attachments.length === 0) || sending) return;

    const currentAttachments = [...attachments];
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: text || 'حلل المرفقات.',
      createdAt: new Date().toISOString(),
      attachmentNames: currentAttachments.map((a) => a.name),
    };
    const streamMsgId = `a-${Date.now() + 1}`;
    const placeholderMsg: ChatMessage = {
      id: streamMsgId,
      role: 'assistant',
      text: '',
      createdAt: new Date().toISOString(),
    };

    const historyForApi = [...messages, userMsg].slice(-4).map((m) => ({
      role: m.role,
      text: m.text,
    }));

    setMessages((prev) => [...prev, userMsg, placeholderMsg]);
    setInput('');
    setAttachments([]);
    setSending(true);
    setVoiceNotice('');

    const prefPatch = detectVoicePrefChange(text);
    let activePrefs = prefsRef.current;
    if (prefPatch) {
      activePrefs = { ...activePrefs, ...prefPatch };
      prefsRef.current = activePrefs;
      setPrefs(activePrefs);
    }

    try {
      const token = getAuthToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'MedCount',
      };
      if (token) headers.Authorization = `Bearer ${token}`;

      const streamCtrl = new AbortController();
      if (streamAbortRef.current) streamAbortRef.current.abort();
      streamAbortRef.current = streamCtrl;

      const resp = await fetch('/api/ai/chat/stream', {
        method: 'POST',
        headers,
        credentials: 'include',
        signal: streamCtrl.signal,
        body: JSON.stringify({
          messages: historyForApi,
          attachments: currentAttachments.map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            dataBase64: a.dataBase64,
            textContent: a.textContent,
          })),
          gender: activePrefs.gender,
          accent: activePrefs.accent,
          systemContext,
        }),
      });

      if (!resp.ok || !resp.body) {
        throw new Error('تعذر الاتصال حالياً.');
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';
      let streamError = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';
        for (const rawEv of events) {
          const lines = rawEv.split('\n');
          let evName = 'message';
          let dataLine = '';
          for (const ln of lines) {
            if (ln.startsWith('event:')) evName = ln.slice(6).trim();
            if (ln.startsWith('data:')) dataLine += ln.slice(5).trim();
          }
          if (!dataLine) continue;
          try {
            const payload = JSON.parse(dataLine) as { text?: string; reply?: string; error?: string };
            if (evName === 'delta' && payload.text) {
              accumulated += payload.text;
              setMessages((prev) =>
                prev.map((m) => (m.id === streamMsgId ? { ...m, text: accumulated } : m))
              );
            } else if (evName === 'done' && payload.reply) {
              accumulated = payload.reply;
              setMessages((prev) =>
                prev.map((m) => (m.id === streamMsgId ? { ...m, text: accumulated } : m))
              );
            } else if (evName === 'error') {
              streamError = payload.error || 'حدث خطأ مؤقت.';
            }
          } catch {
            // ignore malformed chunk
          }
        }
      }

      if (streamError && !accumulated) {
        setMessages((prev) =>
          prev.map((m) => (m.id === streamMsgId ? { ...m, text: streamError, error: true } : m))
        );
      } else if (accumulated && prefsRef.current.autoSpeak) {
        void handleSpeak({ ...placeholderMsg, text: accumulated });
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      const msgText = err instanceof Error ? err.message : 'تعذر الاتصال حالياً.';
      setMessages((prev) =>
        prev.map((m) => (m.id === streamMsgId ? { ...m, text: msgText, error: true } : m))
      );
    } finally {
      streamAbortRef.current = null;
      setSending(false);
    }
  }

  function clearConversation() {
    endVoiceCall();
    if (streamAbortRef.current) {
      streamAbortRef.current.abort();
      streamAbortRef.current = null;
    }
    stopSpeaking();
    setMessages([]);
    setAttachments([]);
    setVoiceNotice('');
    setSending(false);
    try {
      localStorage.removeItem(STORAGE_MESSAGES_KEY);
      sessionStorage.removeItem(STORAGE_MESSAGES_KEY);
    } catch {
      // ignore
    }
  }

  return (
    <div
      className={`relative flex flex-col bg-white overflow-hidden ${
        compact
          ? 'h-full rounded-2xl border border-[#CBD5E1] shadow-2xl'
          : 'rounded-2xl border border-[#E2E8F0] shadow-xs h-[calc(100vh-175px)] min-h-[520px]'
      }`}
    >
      {/* Live Voice Call Overlay */}
      {callActive && (
        <div className="absolute inset-0 z-30 bg-gradient-to-b from-[#0F172A] via-[#1B2560] to-[#0F172A] text-white flex flex-col items-center justify-between p-6 select-none">
          <div className="flex flex-col items-center gap-1.5 text-center">
            <span className="text-base font-bold">المساعد الشخصي</span>
            <span className="font-mono text-xs text-white/75 tracking-wider">
              {formatCallDuration(callSeconds)}
            </span>
          </div>

          <div className="flex flex-col items-center gap-5 w-full max-w-xs text-center">
            <button
              type="button"
              onClick={() => {
                if (callStatus === 'speaking') {
                  stopSpeaking();
                  scheduleCallListen(150);
                } else if (callUsingFallbackMic && callStatus === 'listening') {
                  finishFallbackUtterance();
                }
              }}
              aria-label="تفاعل صوتي"
              className="relative flex items-center justify-center w-36 h-36 cursor-pointer"
            >
              <span
                className={`absolute inset-0 rounded-full transition-all duration-500 ${
                  callStatus === 'speaking'
                    ? 'bg-emerald-400/25 animate-ping'
                    : callStatus === 'listening'
                      ? 'bg-sky-400/25 animate-pulse scale-110'
                      : callStatus === 'thinking'
                        ? 'bg-indigo-400/25 animate-pulse'
                        : 'bg-white/10'
                }`}
              />
              <span
                className={`relative w-28 h-28 rounded-full flex items-center justify-center shadow-2xl transition-colors ${
                  callStatus === 'speaking'
                    ? 'bg-gradient-to-tr from-emerald-500 to-teal-300'
                    : callStatus === 'listening'
                      ? 'bg-gradient-to-tr from-sky-500 to-indigo-400'
                      : callStatus === 'thinking'
                        ? 'bg-gradient-to-tr from-indigo-500 to-purple-400'
                        : 'bg-slate-600'
                }`}
              >
                {callStatus === 'thinking' ? (
                  <Loader2 className="w-10 h-10 text-white animate-spin" />
                ) : callStatus === 'muted' ? (
                  <MicOff className="w-10 h-10 text-white" />
                ) : callStatus === 'speaking' ? (
                  <Volume2 className="w-10 h-10 text-white" />
                ) : (
                  <Mic className="w-10 h-10 text-white" />
                )}
              </span>
            </button>

            <div className="text-sm font-bold text-white/95">
              {callStatus === 'listening'
                ? 'يستمع...'
                : callStatus === 'thinking'
                  ? 'يفكر...'
                  : callStatus === 'speaking'
                    ? 'يتحدث...'
                    : 'مكتوم'}
            </div>

            {callUsingFallbackMic && callStatus === 'listening' && (
              <button
                type="button"
                onClick={finishFallbackUtterance}
                className="px-4 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-xs font-bold cursor-pointer"
              >
                إرسال الآن
              </button>
            )}

            <div className="min-h-[44px] w-full text-xs leading-relaxed text-white/80 line-clamp-3">
              {callStatus === 'listening'
                ? callTranscript
                : callReplyText || callTranscript}
            </div>
          </div>

          <div className="flex items-center justify-center gap-6">
            <button
              type="button"
              onClick={toggleCallMute}
              title={callMuted ? 'إلغاء الكتم' : 'كتم الميكروفون'}
              className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                callMuted
                  ? 'bg-amber-500 hover:bg-amber-600 text-white'
                  : 'bg-white/15 hover:bg-white/25 text-white'
              }`}
            >
              {callMuted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
            </button>
            <button
              type="button"
              onClick={endVoiceCall}
              title="إنهاء المكالمة"
              className="w-14 h-14 rounded-full bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center shadow-lg cursor-pointer"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
          </div>
        </div>
      )}

      {/* Header (draggable handle when floating!) */}
      <div
        onPointerDown={onHeaderPointerDown}
        className={`px-3.5 py-2.5 bg-gradient-to-l from-[#2E3A87] to-[#1E2B6B] text-white flex items-center justify-between gap-2 shrink-0 select-none ${
          onHeaderPointerDown ? 'cursor-move touch-none' : ''
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
            <Bot className="w-5 h-5 text-white" />
          </div>
          <div className="text-sm font-bold leading-none truncate">المساعد الشخصي</div>
          {onHeaderPointerDown && <GripHorizontal className="w-4 h-4 text-white/50 shrink-0 hidden sm:inline" />}
        </div>

        <div className="flex items-center gap-1 shrink-0" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => void startVoiceCall()}
            title="اتصال صوتي"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-[11px] font-bold cursor-pointer transition-colors"
          >
            <PhoneCall className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">اتصال</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (prefs.autoSpeak) stopSpeaking();
              setPrefs((p) => ({ ...p, autoSpeak: !p.autoSpeak }));
            }}
            title={prefs.autoSpeak ? 'إيقاف الصوت التلقائي' : 'تشغيل الصوت التلقائي'}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
              prefs.autoSpeak
                ? 'bg-sky-500 text-white'
                : 'hover:bg-white/15 text-white/90'
            }`}
          >
            {prefs.autoSpeak ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          </button>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={clearConversation}
              title="مسح"
              className="p-1.5 rounded-lg hover:bg-white/15 text-white/90 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          {onToggleExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              title={expanded ? 'تصغير' : 'تكبير'}
              className="p-1.5 rounded-lg hover:bg-white/15 text-white/90 cursor-pointer"
            >
              {expanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="إغلاق"
              className="p-1.5 rounded-lg hover:bg-white/15 text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5 bg-[#F8FAFC]">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-2">
            <div className="w-12 h-12 rounded-2xl bg-[#E8EBF7] text-[#2E3A87] flex items-center justify-center">
              <Bot className="w-6 h-6" />
            </div>
            <div className="text-sm font-bold text-slate-800">المساعد الشخصي</div>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.role === 'user' ? 'justify-start' : 'justify-end'}`}
            >
              <div
                className={`max-w-[90%] sm:max-w-[82%] rounded-2xl px-3.5 py-2 shadow-xs ${
                  m.role === 'user'
                    ? 'bg-[#2E3A87] text-white rounded-tr-sm'
                    : m.error
                      ? 'bg-rose-50 border border-rose-200 text-rose-900 rounded-tl-sm'
                      : 'bg-white border border-[#E2E8F0] text-slate-800 rounded-tl-sm'
                }`}
              >
                {m.attachmentNames && m.attachmentNames.length > 0 && (
                  <div className="flex flex-wrap gap-1 mb-1">
                    {m.attachmentNames.map((n, i) => (
                      <span
                        key={i}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/15 text-[10px] font-semibold"
                      >
                        <Paperclip className="w-2.5 h-2.5" />
                        <span className="truncate max-w-[130px]">{n}</span>
                      </span>
                    ))}
                  </div>
                )}

                {m.role === 'user' ? (
                  <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">{m.text}</p>
                ) : m.text ? (
                  <SafeMessageBody text={m.text} />
                ) : (
                  <Loader2 className="w-4 h-4 animate-spin text-[#2E3A87] my-1" />
                )}

                {m.role === 'assistant' && m.text && !m.error && (
                  <div className="mt-1.5 pt-1 border-t border-slate-100 flex items-center gap-2 text-[11px] text-slate-500">
                    <button
                      type="button"
                      onClick={() => void handleSpeak(m)}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold cursor-pointer ${
                        speakingId === m.id ? 'bg-[#2E3A87] text-white' : 'hover:bg-slate-100'
                      }`}
                    >
                      {speakingId === m.id ? (
                        <Square className="w-3 h-3 fill-current" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5" />
                      )}
                      <span>{speakingId === m.id ? 'إيقاف' : 'صوت'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(m.text).catch(() => {});
                        setCopiedId(m.id);
                        setTimeout(() => setCopiedId(null), 1500);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md hover:bg-slate-100 font-semibold cursor-pointer"
                    >
                      {copiedId === m.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedId === m.id ? 'تم' : 'نسخ'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))
        )}
        <div ref={scrollEndRef} />
      </div>

      {(voiceNotice || transcribing) && (
        <div className="px-3 py-1 bg-amber-50 border-t border-amber-200 text-[11px] font-semibold text-amber-900 flex items-center justify-between shrink-0">
          <span>{transcribing ? 'جارٍ التحويل...' : voiceNotice}</span>
          {!transcribing && (
            <button type="button" onClick={() => setVoiceNotice('')} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {attachments.length > 0 && (
        <div className="px-3 py-1.5 bg-white border-t border-slate-100 flex flex-wrap gap-1.5 shrink-0">
          {attachments.map((att) => (
            <div
              key={att.id}
              className="flex items-center gap-1.5 px-2 py-1 rounded-xl border border-slate-200 bg-slate-50 text-[11px]"
            >
              {att.previewUrl ? (
                <img src={att.previewUrl} alt="" className="w-6 h-6 rounded object-cover shrink-0" />
              ) : att.kind === 'spreadsheet' ? (
                <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : att.kind === 'image' ? (
                <ImageIcon className="w-4 h-4 text-sky-600 shrink-0" />
              ) : (
                <FileText className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span className="font-bold text-slate-800 truncate max-w-[100px]">{att.name}</span>
              <button
                type="button"
                onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                className="text-slate-400 hover:text-rose-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Composer */}
      <div className="p-2 bg-white border-t border-slate-200 shrink-0">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,application/pdf,.pdf,.xlsx,.xls,.csv,.txt,.json,.md"
          className="hidden"
          onChange={(e) => {
            void handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="flex items-end gap-1.5">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={sending || attachments.length >= 4}
            title="إرفاق"
            className="w-10 h-10 rounded-xl border border-slate-200 hover:border-[#2E3A87] text-slate-700 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-45"
          >
            <Paperclip className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => void toggleVoiceRecording()}
            disabled={sending || transcribing}
            title="صوت"
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-45 ${
              recording
                ? 'bg-rose-600 border-rose-600 text-white animate-pulse'
                : 'border-slate-200 hover:border-[#0E7CC4] text-slate-700'
            }`}
          >
            {recording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>

          <textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendMessage();
              }
            }}
            placeholder={recording ? 'استماع...' : 'اكتب رسالتك...'}
            className="flex-1 min-h-[40px] max-h-28 px-3 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-[#2E3A87] text-[13px] resize-none leading-snug"
          />

          <button
            type="button"
            onClick={() => void sendMessage()}
            disabled={sending || (!input.trim() && attachments.length === 0)}
            title="إرسال"
            className="w-10 h-10 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-45"
          >
            <Send className="w-4 h-4 -rotate-90" />
          </button>
        </div>
      </div>
    </div>
  );
}

function loadSavedLauncherPos(): { x: number; y: number } | null {
  try {
    const raw = localStorage.getItem(STORAGE_LAUNCHER_POS_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (typeof p?.x === 'number' && typeof p?.y === 'number' && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      return { x: p.x, y: p.y };
    }
    return null;
  } catch {
    return null;
  }
}

export function AIChatWidget({
  systemContext,
  sessionKey,
}: {
  systemContext?: string;
  sessionKey?: string | number | null;
}) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setOpen(false);
    setExpanded(false);
  }, [sessionKey]);
  const [launcherPos, setLauncherPos] = useState<{ x: number; y: number } | null>(() => {
    const saved = loadSavedLauncherPos();
    if (!saved || typeof window === 'undefined') return null;
    return {
      x: Math.max(8, Math.min(window.innerWidth - 64, saved.x)),
      y: Math.max(8, Math.min(window.innerHeight - 64, saved.y)),
    };
  });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const launcherDragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    btnW: number;
    btnH: number;
    moved: boolean;
  } | null>(null);
  const launcherBtnRef = useRef<HTMLButtonElement>(null);
  const skipNextClickRef = useRef(false);

  useEffect(() => {
    function onMove(e: PointerEvent) {
      if (dragRef.current) {
        const dx = e.clientX - dragRef.current.startX;
        const dy = e.clientY - dragRef.current.startY;
        const winW = window.innerWidth;
        const winH = window.innerHeight;
        const w = Math.min(410, winW - 16);
        const h = Math.min(540, winH - 96);
        const nextX = Math.max(8, Math.min(winW - w - 8, dragRef.current.origX + dx));
        const nextY = Math.max(8, Math.min(winH - h - 8, dragRef.current.origY + dy));
        setPos({ x: nextX, y: nextY });
      }
      if (launcherDragRef.current) {
        const d = launcherDragRef.current;
        const dx = e.clientX - d.startX;
        const dy = e.clientY - d.startY;
        if (!d.moved && Math.hypot(dx, dy) > 6) {
          d.moved = true;
        }
        if (d.moved) {
          const winW = window.innerWidth;
          const winH = window.innerHeight;
          const nextX = Math.max(8, Math.min(winW - d.btnW - 8, d.origX + dx));
          const nextY = Math.max(8, Math.min(winH - d.btnH - 8, d.origY + dy));
          setLauncherPos({ x: nextX, y: nextY });
        }
      }
    }
    function onUp() {
      dragRef.current = null;
      if (launcherDragRef.current) {
        if (launcherDragRef.current.moved) {
          skipNextClickRef.current = true;
          setLauncherPos((cur) => {
            if (cur) {
              try {
                localStorage.setItem(STORAGE_LAUNCHER_POS_KEY, JSON.stringify(cur));
              } catch {
                // ignore
              }
            }
            return cur;
          });
        }
        launcherDragRef.current = null;
      }
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, []);

  useEffect(() => {
    function onResize() {
      setLauncherPos((cur) => {
        if (!cur) return cur;
        const w = launcherBtnRef.current?.offsetWidth || 56;
        const h = launcherBtnRef.current?.offsetHeight || 56;
        return {
          x: Math.max(8, Math.min(window.innerWidth - w - 8, cur.x)),
          y: Math.max(8, Math.min(window.innerHeight - h - 8, cur.y)),
        };
      });
    }
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  function startDrag(e: React.PointerEvent<HTMLDivElement>) {
    if (expanded) return;
    const winW = window.innerWidth;
    const winH = window.innerHeight;
    const w = Math.min(410, winW - 16);
    const h = Math.min(540, winH - 96);
    const currentX = pos ? pos.x : 16;
    const currentY = pos ? pos.y : Math.max(12, winH - h - (winW < 1024 ? 96 : 24));
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: currentX,
      origY: currentY,
    };
  }

  function startLauncherDrag(e: React.PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const rect = e.currentTarget.getBoundingClientRect();
    launcherDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left,
      origY: rect.top,
      btnW: rect.width,
      btnH: rect.height,
      moved: false,
    };
  }

  return (
    <div className="no-print">
      {open && (
        <div
          style={
            !expanded && pos
              ? {
                  left: `${pos.x}px`,
                  top: `${pos.y}px`,
                  width: `${Math.min(410, typeof window !== 'undefined' ? window.innerWidth - 16 : 410)}px`,
                  height: `${Math.min(540, typeof window !== 'undefined' ? window.innerHeight - 96 : 540)}px`,
                }
              : undefined
          }
          className={`fixed z-50 ${
            expanded
              ? 'inset-2 sm:inset-5'
              : pos
                ? ''
                : 'bottom-[94px] lg:bottom-6 left-2 right-2 sm:right-auto sm:left-6 sm:w-[410px] h-[540px] max-h-[calc(100vh-120px)]'
          }`}
        >
          <AIChatPanel
            compact
            expanded={expanded}
            onToggleExpand={() => {
              setExpanded((v) => !v);
            }}
            onHeaderPointerDown={startDrag}
            onClose={() => {
              setOpen(false);
              setExpanded(false);
            }}
            systemContext={systemContext}
            sessionKey={sessionKey}
          />
        </div>
      )}

      {!open && (
        <button
          ref={launcherBtnRef}
          type="button"
          onPointerDown={startLauncherDrag}
          onClick={() => {
            if (skipNextClickRef.current) {
              skipNextClickRef.current = false;
              return;
            }
            setOpen(true);
          }}
          style={
            launcherPos
              ? { left: `${launcherPos.x}px`, top: `${launcherPos.y}px`, right: 'auto', bottom: 'auto' }
              : undefined
          }
          aria-label="مساعد المحضر"
          title="مساعد المحضر"
          className={`fixed z-40 h-14 w-14 sm:w-auto sm:px-4 rounded-full bg-gradient-to-l from-[#2E3A87] to-[#0E7CC4] hover:from-[#222C6B] hover:to-[#0A64A0] text-white shadow-xl flex items-center justify-center gap-2 cursor-grab active:cursor-grabbing touch-none select-none ${
            launcherPos ? '' : 'bottom-[94px] lg:bottom-6 left-4 lg:left-6'
          }`}
        >
          <Bot className="w-6 h-6 shrink-0" />
          <span className="text-xs font-bold whitespace-nowrap hidden sm:inline">مساعد المحضر</span>
        </button>
      )}
    </div>
  );
}
