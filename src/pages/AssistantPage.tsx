import React, { useState } from 'react';
import { Bot, Send } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';

export const AssistantPage: React.FC = () => {
  const { session } = useAuth();
  const [messages, setMessages] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([
    {
      role: 'assistant',
      content:
        'Hello! I am My Investment Analyst. Ask me about your portfolio sector concentration, which holdings look overvalued, or how to deploy additional cash in staggered tranches.',
    },
  ]);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session || !input.trim() || sending) return;

    const userMsg = input.trim();
    const updatedHistory = [...messages, { role: 'user' as const, content: userMsg }];
    setMessages(updatedHistory);
    setInput('');
    setError('');
    setSending(true);

    try {
      const res = await fetch('/api/ai-chat', {
        method: 'POST',
        signal: AbortSignal.timeout(32000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ message: userMsg, history: messages.slice(1).slice(-8) }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || typeof data?.reply !== 'string' || !data.reply.trim()) {
        throw new Error(typeof data?.error === 'string' ? data.error : 'The analyst is unavailable. Please retry.');
      }
      setMessages([...updatedHistory, { role: 'assistant', content: data.reply }]);
    } catch (err) {
      setMessages(messages);
      setInput(userMsg);
      setError(err instanceof Error && err.name === 'Error' ? err.message : 'Connection interrupted. Please retry.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto flex flex-col h-[calc(100vh-8rem)]">
      <div className="mb-4">
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
          <Bot className="w-6 h-6 text-emerald-400" /> My Investment Analyst
        </h1>
        <p className="text-xs text-slate-400">Context-aware AI advisor grounded in your actual holdings and long-term risk profile</p>
      </div>

      <div className="flex-1 bg-slate-900 border border-slate-800 rounded-xl p-4 overflow-y-auto space-y-4">
        {messages.map((m, idx) => (
          <div
            key={idx}
            className={`p-3.5 rounded-xl text-xs leading-relaxed max-w-[85%] whitespace-pre-wrap ${
              m.role === 'user'
                ? 'bg-emerald-600/20 border border-emerald-500/30 text-slate-100 ml-auto'
                : 'bg-slate-950 border border-slate-800 text-slate-300'
            }`}
          >
            {m.content}
          </div>
        ))}
      </div>

      {error && <p role="alert" className="mt-2 text-sm text-amber-300">{error}</p>}
      <form onSubmit={sendMessage} className="mt-3 flex gap-2">
        <input
          disabled={sending}
          maxLength={4000}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="e.g., Is my portfolio too concentrated in one sector? How should I invest ₹15,000?"
          className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 text-xs focus:outline-none focus:border-emerald-500"
        />
        <button
          type="submit"
          disabled={sending}
          className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white px-5 rounded-xl inline-flex items-center gap-1.5 text-xs font-semibold"
        >
          <Send className="w-4 h-4" />
          {sending ? 'Thinking...' : 'Ask'}
        </button>
      </form>
    </div>
  );
};