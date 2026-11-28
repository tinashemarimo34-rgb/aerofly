import React, { useState, useRef, useEffect } from 'react';
import {
  ArrowRight,
  Bot,
  Plane,
  Send,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { CabinClass } from '../types/aerofly.ts';

interface SuggestedFlight {
  id: string;
  flight_number: string;
  origin_code: string;
  destination_code: string;
  departure_time: string;
  aircraft_model: string;
  base_economy_price: number;
  base_business_price: number;
  base_first_price: number;
  available_total: number;
}

interface ChatEntry {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  suggestedFlights?: SuggestedFlight[];
  toolsUsed?: string[];
  configured?: boolean;
}

interface AiAssistantPanelProps {
  onOpenFlightIn3D: (flightId: string, cabin?: CabinClass) => void;
}

const SAMPLE_PROMPTS = [
  'Find cheapest non-stop Economy flights from Harare or Dubai',
  'Which upcoming flights are operated by the Airbus A380-800 or 787-9 Dreamliner?',
  'Check available Business and First Class window seats on AF 710',
  'Summarize my upcoming bookings, checked baggage allowances, and cancellation rules',
];

export const AiAssistantPanel: React.FC<AiAssistantPanelProps> = ({ onOpenFlightIn3D }) => {
  const [messages, setMessages] = useState<ChatEntry[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Welcome to AEROFLY Travel Concierge. Every flight search, seat count, aircraft configuration, and booking answer I provide is queried live from the AEROFLY reservation database.',
      configured: true,
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const sendPrompt = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;

    const userMsg: ChatEntry = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
    };

    const nextHistory = [...messages, userMsg]
      .filter((m) => m.id !== 'welcome')
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);
    setError(null);

    try {
      const res = await apiFetch<{
        reply: string;
        configured: boolean;
        suggestedFlights?: SuggestedFlight[];
        toolsUsed?: string[];
      }>('/api/ai/assistant', {
        method: 'POST',
        body: JSON.stringify({
          prompt: trimmed,
          history: nextHistory.slice(0, -1),
        }),
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: res.reply,
          suggestedFlights: res.suggestedFlights || [],
          toolsUsed: res.toolsUsed || [],
          configured: res.configured,
        },
      ]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI Concierge right now.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="bg-[#071124] text-white rounded-xl p-6 border border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#0E1F3D] border border-[#C8A24D]/60 flex items-center justify-center shrink-0">
            <Bot className="w-5 h-5 text-[#C8A24D]" />
          </div>
          <div>
            <p className="text-xs text-[#C8A24D] font-medium">AEROFLY Concierge Intelligence</p>
            <h1 className="text-xl font-semibold">Live Flight, Cabin &amp; Booking Assistant</h1>
          </div>
        </div>
        <div className="inline-flex items-center gap-1.5 text-xs text-slate-300 font-mono-tabular">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          Live SQLite Function-Calling Verified
        </div>
      </div>

      {/* Quick Prompts */}
      <div className="flex flex-wrap gap-2">
        {SAMPLE_PROMPTS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={loading}
            onClick={() => sendPrompt(q)}
            className="text-left px-3.5 py-2 rounded-lg bg-white border border-slate-200 hover:border-[#C8A24D] text-xs font-medium text-slate-700 transition-colors disabled:opacity-50"
          >
            <Sparkles className="w-3 h-3 inline mr-1.5 text-[#C8A24D]" />
            {q}
          </button>
        ))}
      </div>

      {/* Conversation Transcript */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col h-[540px]">
        <div ref={scrollRef} className="flex-1 overflow-y-auto p-5 space-y-5 bg-slate-50/50">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {msg.role === 'assistant' && (
                <div className="w-8 h-8 rounded-lg bg-[#071124] text-[#C8A24D] flex items-center justify-center shrink-0 mt-0.5">
                  <Bot className="w-4 h-4" />
                </div>
              )}

              <div
                className={`max-w-[82%] space-y-3 ${
                  msg.role === 'user'
                    ? 'bg-[#071124] text-white rounded-xl px-4 py-3 text-sm'
                    : 'bg-white border border-slate-200 text-slate-800 rounded-xl px-4 py-3.5 text-sm shadow-sm'
                }`}
              >
                <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>

                {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                  <div className="text-[11px] font-mono-tabular text-slate-500 border-t border-slate-100 pt-2">
                    Verified live tools: {Array.from(new Set(msg.toolsUsed)).join(' · ')}
                  </div>
                )}

                {msg.suggestedFlights && msg.suggestedFlights.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
                    {msg.suggestedFlights.map((fl) => (
                      <div
                        key={fl.id}
                        className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between font-mono-tabular">
                          <span className="font-bold text-[#071124] flex items-center gap-1">
                            <Plane className="w-3 h-3 text-[#C8A24D]" />
                            {fl.flight_number}
                          </span>
                          <span className="text-emerald-700 font-semibold">
                            {fl.available_total} seats open
                          </span>
                        </div>
                        <div className="font-semibold text-slate-800">
                          {fl.origin_code} → {fl.destination_code} · {fl.aircraft_model}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono-tabular">
                          Eco ${fl.base_economy_price} · Biz ${fl.base_business_price} · First $
                          {fl.base_first_price}
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenFlightIn3D(fl.id)}
                          className="w-full mt-1 inline-flex items-center justify-center gap-1 py-1.5 px-3 rounded-md bg-[#071124] hover:bg-[#0E1F3D] text-white text-[11px] font-semibold"
                        >
                          Open 3D Cabin &amp; Reserve
                          <ArrowRight className="w-3 h-3 text-[#C8A24D]" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {msg.role === 'user' && (
                <div className="w-8 h-8 rounded-lg bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 mt-0.5">
                  <User className="w-4 h-4" />
                </div>
              )}
            </div>
          ))}

          {loading && (
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-[#071124] text-[#C8A24D] flex items-center justify-center">
                <Bot className="w-4 h-4" />
              </div>
              <div className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-xs text-slate-500 font-mono-tabular">
                Querying live AEROFLY schedule, fleet &amp; seat inventory...
              </div>
            </div>
          )}
        </div>

        {error && (
          <div className="px-4 py-2 bg-red-50 border-t border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendPrompt(input);
          }}
          className="p-3 bg-white border-t border-slate-200 flex items-center gap-2.5"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about routes, Airbus/Boeing fleet cabins, open window seats, baggage fees, or your trips..."
            className="flex-1 px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#071124]"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5 text-[#C8A24D]" />
            Ask Concierge
          </button>
        </form>
      </div>
    </div>
  );
};
